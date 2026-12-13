import pg from "pg";
import { sql, Sql } from "./sql";
export { sql, Sql };

// ---- Type parsing: make node-postgres return exactly what the application has always received. ----
// All DateTime columns are TIMESTAMP(3) WITHOUT time zone holding UTC wall-clock values. node-postgres would read them as LOCAL time, so they are
// parsed (and written, see parseInputDatesAsUTC) as UTC. DATE columns become a Date at UTC midnight; int8 (count(*), sum(int)) becomes a number.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (v) => new Date(`${v.replace(" ", "T")}Z`));
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => new Date(`${v}T00:00:00.000Z`));
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.defaults.parseInputDatesAsUTC = true;

/** Raised for "no row" where the caller expected one (the equivalent of the old findUniqueOrThrow). */
export class NotFoundError extends Error { constructor(what = "row") { super(`${what} not found`); this.name = "NotFoundError"; } }
const code = (e: unknown) => (e as { code?: string } | null)?.code;
/** unique_violation (the old Prisma P2002) */
export const isUnique = (e: unknown) => code(e) === "23505";
/** foreign_key_violation (the old P2003) */
export const isForeignKey = (e: unknown) => code(e) === "23503";

export interface Db {
  /** All rows. */
  rows<T = Record<string, unknown>>(q: Sql): Promise<T[]>;
  /** First row or null. */
  maybe<T = Record<string, unknown>>(q: Sql): Promise<T | null>;
  /** First row; throws NotFoundError when there is none. */
  one<T = Record<string, unknown>>(q: Sql): Promise<T>;
  /** Run a statement, return the number of affected rows. */
  exec(q: Sql): Promise<number>;
  /** Single number from a `SELECT count(*) ...` style query. */
  count(q: Sql): Promise<number>;
  /** Run fn inside BEGIN ... COMMIT on ONE connection (ROLLBACK if it throws). Works through Neon's pooled (PgBouncer, transaction mode) endpoint. */
  tx<T>(fn: (t: Db) => Promise<T>): Promise<T>;
  /** Close the pool (scripts and tests). */
  end(): Promise<void>;
}

type Runner = Pick<pg.Pool | pg.PoolClient, "query">;
const make = (run: Runner, owner?: { pool: () => pg.Pool }): Db => {
  const go = async (q: Sql) => { const { text, values } = q.toQuery(); return run.query(text, values as unknown[]); };
  const self: Db = {
    rows: async <T>(q: Sql) => (await go(q)).rows as T[],
    maybe: async <T>(q: Sql) => ((await go(q)).rows[0] as T | undefined) ?? null,
    one: async <T>(q: Sql) => { const r = (await go(q)).rows[0] as T | undefined; if (!r) throw new NotFoundError(); return r; },
    exec: async (q) => (await go(q)).rowCount ?? 0,
    count: async (q) => Number(Object.values((await go(q)).rows[0] ?? { n: 0 })[0] ?? 0),
    tx: async (fn) => {
      if (!owner) return fn(self); // already inside a transaction: join it (no savepoints; an inner failure aborts the whole unit, as before)
      const c = await owner.pool().connect();
      try {
        await c.query("BEGIN");
        const r = await fn(make(c));
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    end: async () => { /* closed through the exported db (pool owner) */ },
  };
  return self;
};

// One pool per server process (kept on globalThis so Next.js hot reload does not open a new pool every time).
// DATABASE_URL should be Neon's POOLED connection string (host contains "-pooler"). Behind PgBouncer (transaction mode) this code is safe because it
// never uses named prepared statements, SET / session state, LISTEN or session-level advisory locks. Each query is a single statement or an explicit tx().
const g = globalThis as unknown as { __pgPool?: pg.Pool; __db?: Db };
function pool(): pg.Pool {
  if (g.__pgPool) return g.__pgPool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const p = new pg.Pool({
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX) || 5,          // small: Neon's pooler multiplexes many app connections onto few server connections
    idleTimeoutMillis: 10_000,                           // release idle sockets quickly (serverless friendly, Neon computes auto-suspend)
    connectionTimeoutMillis: 15_000,                     // allows for a cold Neon compute waking up
    allowExitOnIdle: true,
  });
  p.on("error", (e) => console.error("pg pool: idle client error", e.message)); // an idle connection dropped by the server must not crash the process
  return (g.__pgPool = p);
}
const real = (): Db => (g.__db ??= make(pool(), { pool }));

/** Lazy: the pool is created on the first query, so importing this module never needs DATABASE_URL (build, type checks). */
export const db: Db = new Proxy({} as Db, {
  get(_t, prop: keyof Db) {
    if (prop === "end") return async () => { const p = g.__pgPool; g.__pgPool = undefined; g.__db = undefined; if (p) await p.end(); };
    return real()[prop];
  },
});
