import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import pg from "pg";
import { SKIP } from "./_db";

// The catch-up migration must be a no-op on a healthy database (and safe to run again), and the read-only diagnostic query must agree that nothing is missing.
// Runs against TEST_DATABASE_URL only.
const client = () => new pg.Client({ connectionString: process.env.DATABASE_URL });
const REPAIR = readFileSync("db/migrations/20261213000000_repair_schema_idempotent.sql", "utf8"), CHECK = readFileSync("db/diagnostics/schema-check.sql", "utf8");
const fingerprint = async (c: pg.Client) => (await c.query(`SELECT md5(string_agg(x, '|' ORDER BY x)) h, count(*)::int n FROM (
  SELECT table_name || '.' || column_name || ':' || udt_name || ':' || is_nullable || ':' || COALESCE(column_default, '') x FROM information_schema.columns WHERE table_schema = current_schema()
  UNION ALL SELECT 'idx ' || indexdef FROM pg_indexes WHERE schemaname = current_schema()
  UNION ALL SELECT 'con ' || conname || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = current_schema()::regnamespace) s`)).rows[0] as { h: string; n: number };

test("repair migration: no-op and repeatable on a healthy database; diagnostics report NO PROBLEMS", { skip: SKIP }, async () => {
  const c = client(); await c.connect();
  try {
    const before = await fingerprint(c), rows = (await c.query(`SELECT count(*)::int n FROM "Article"`)).rows[0].n;
    for (let i = 0; i < 2; i++) { await c.query("BEGIN"); await c.query(REPAIR); await c.query("COMMIT"); }
    assert.deepEqual(await fingerprint(c), before, "schema unchanged by running the catch-up migration twice");
    assert.equal((await c.query(`SELECT count(*)::int n FROM "Article"`)).rows[0].n, rows, "no row added or removed");
    const res = (await c.query(CHECK)).rows as { severity: string; problem: string }[];
    assert.deepEqual(res.filter((r) => r.severity === "PROBLEM" || r.severity === "WARNING"), [], "no PROBLEM / WARNING rows");
    assert.ok(res.some((r) => r.severity === "OK"), "OK row present");
  } finally { await c.end(); }
});

test("diagnostics: a missing table is reported (and nothing is changed by looking)", { skip: SKIP }, async () => {
  const c = client(); await c.connect();
  try {
    await c.query("BEGIN");
    try {
      await c.query(`DROP TABLE "HomePick"; DROP TABLE "HomeSection"`); // inside a transaction that is rolled back below
      const res = (await c.query(CHECK)).rows as { severity: string; object: string; problem: string }[];
      assert.ok(res.some((r) => r.severity === "PROBLEM" && r.object === "HomeSection" && r.problem === "MISSING TABLE"), "HomeSection reported missing");
      assert.ok(res.some((r) => r.severity === "PROBLEM" && r.object === "HomePick"), "HomePick reported missing");
      assert.ok(!res.some((r) => r.severity === "OK"));
      await c.query(REPAIR); // the catch-up migration recreates both
      const after = (await c.query(CHECK)).rows as { severity: string }[];
      assert.ok(after.some((r) => r.severity === "OK") && !after.some((r) => r.severity === "PROBLEM"), "repaired inside the transaction");
    } finally { await c.query("ROLLBACK"); }
    assert.equal((await c.query(`SELECT to_regclass('"HomeSection"') IS NOT NULL ok`)).rows[0].ok, true, "the real table is untouched (rolled back)");
  } finally { await c.end(); }
});
