// Applies db/migrations/*.sql in order. Replaces `prisma migrate deploy`.
//
//   npm run db:migrate                 apply every pending migration
//   npm run db:migrate -- --status     only report (applied / pending); writes nothing at all
//
// SAFETY
//  * It never drops, truncates or resets anything by itself. It only runs the migration files, each in its own transaction.
//  * A database that Prisma created (it has "_prisma_migrations") is ADOPTED: the migrations Prisma already applied are recorded as applied and are
//    not run again; only the new ones run. Prisma's own bookkeeping table is left untouched.
//  * A database that has application tables but no migration bookkeeping at all is NOT guessed at: the script stops and says so.
//  * Use Neon's DIRECT (non-pooled) connection for migrations when you can: set DATABASE_URL_UNPOOLED (preferred over DATABASE_URL here).
//    Locking uses pg_advisory_xact_lock inside the transaction, which is also correct through a pooler.
import { createHash } from "crypto";
import { readdirSync, readFileSync } from "fs";
import path from "path";
import pg from "pg";

const DIR = path.join(process.cwd(), "db", "migrations");
const STATUS_ONLY = process.argv.includes("--status");
const LOCK = 7_243_100; // arbitrary constant shared by every runner of this project

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set"); process.exit(2); }
const host = (() => { try { return new URL(url).host; } catch { return "?"; } })();

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const name = (f: string) => f.replace(/\.sql$/, "");
const body = (f: string) => readFileSync(path.join(DIR, f), "utf8");
const sum = (s: string) => createHash("sha256").update(s).digest("hex");

async function main() {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const has = async (t: string) => (await c.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public."${t}"`])).rows[0].ok as boolean;
    const ledgerExists = await has("_schema_migrations"), prisma = await has("_prisma_migrations"), app = await has("Article");
    console.log(`target: ${host}${STATUS_ONLY ? "  (status only, nothing is written)" : ""}`);

    // ---- which migrations are already applied? ----
    const applied = new Set<string>();
    const adopt: string[] = [];
    if (ledgerExists) (await c.query(`SELECT name FROM "_schema_migrations"`)).rows.forEach((r) => applied.add(r.name));
    if (prisma) {
      const r = await c.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`);
      const known = new Set(files.map(name));
      for (const { migration_name: n } of r.rows as { migration_name: string }[]) {
        if (known.has(n)) { if (!applied.has(n)) adopt.push(n); applied.add(n); }
        else console.warn(`  note: Prisma applied "${n}", which has no file in db/migrations (ignored)`);
      }
      const half = await c.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
      if (half.rowCount) { console.error(`STOP: Prisma left unfinished migration(s): ${half.rows.map((x) => x.migration_name).join(", ")}. Resolve them first.`); process.exit(1); }
    }
    if (!ledgerExists && !prisma && app) {
      console.error('STOP: this database has application tables ("Article") but no migration history (neither "_prisma_migrations" nor "_schema_migrations").\nI will not guess which migrations it already has. Tell me which database this is, or create the history yourself.');
      process.exit(1);
    }

    const pending = files.filter((f) => !applied.has(name(f)));
    console.log(`applied: ${[...applied].sort().join(", ") || "(none)"}`);
    console.log(`pending: ${pending.map(name).join(", ") || "(none)"}`);
    if (adopt.length) console.log(`adopting from Prisma history (no SQL is run for these): ${adopt.join(", ")}`);
    if (STATUS_ONLY) return;

    await c.query(`CREATE TABLE IF NOT EXISTS "_schema_migrations" (name TEXT PRIMARY KEY, checksum TEXT, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), source TEXT NOT NULL DEFAULT 'sql')`);
    for (const n of adopt) await c.query(`INSERT INTO "_schema_migrations" (name, checksum, source) VALUES ($1, $2, 'prisma') ON CONFLICT DO NOTHING`, [n, sum(body(`${n}.sql`))]);

    for (const f of pending) {
      const n = name(f);
      await c.query("BEGIN");
      try {
        await c.query("SELECT pg_advisory_xact_lock($1)", [LOCK]); // two runners at once: the second waits, then sees the first one's record
        if ((await c.query(`SELECT 1 FROM "_schema_migrations" WHERE name = $1`, [n])).rowCount) { await c.query("COMMIT"); console.log(`  ${n}: applied meanwhile by another runner`); continue; }
        const text = body(f);
        await c.query(text);
        await c.query(`INSERT INTO "_schema_migrations" (name, checksum) VALUES ($1, $2)`, [n, sum(text)]);
        await c.query("COMMIT");
        console.log(`  ${n}: applied`);
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        console.error(`  ${n}: FAILED, rolled back (${(e as Error).message}). Nothing from this migration was kept.`);
        process.exit(1);
      }
    }
    console.log("done.");
  } finally { await c.end(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
