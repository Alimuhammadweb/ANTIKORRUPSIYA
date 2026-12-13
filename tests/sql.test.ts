import { test, after } from "node:test";
import assert from "node:assert/strict";
import { sql } from "../src/lib/sql";
import { SKIP, RUN } from "./_db";

// ---- the builder (pure) ----
test("sql: values are always bound parameters, never part of the statement text", () => {
  const evil = "x'; DROP TABLE \"User\"; --", q = sql`SELECT * FROM "User" WHERE "email" = ${evil} AND "id" = ${7}`.toQuery();
  assert.equal(q.text, 'SELECT * FROM "User" WHERE "email" = $1 AND "id" = $2'); assert.deepEqual(q.values, [evil, 7]);
  assert.ok(!q.text.includes("DROP"));
});
test("sql: fragments nest and parameters are renumbered in order", () => {
  const a = sql`"a" = ${1}`, b = sql.or([sql`"b" = ${2}`, sql`"c" = ${3}`]), q = sql`SELECT 1 WHERE ${sql.and([a, null, false, b])} LIMIT ${10}`.toQuery();
  assert.equal(q.text, 'SELECT 1 WHERE ("a" = $1 AND ("b" = $2 OR "c" = $3)) LIMIT $4'); assert.deepEqual(q.values, [1, 2, 3, 10]);
  assert.equal(sql`${sql.and([])}`.text, "TRUE"); assert.equal(sql`${sql.or([])}`.text, "FALSE");
  assert.equal(sql`SELECT ${sql.join([sql`${1}`, sql`${2}`])}`.text, "SELECT $1, $2");
});
test("sql.raw accepts only plain identifiers / ASC / DESC and refuses everything else", () => {
  assert.equal(sql`ORDER BY ${sql.raw('"x"'.replace(/"/g, ""))} ${sql.raw("DESC")}`.text, "ORDER BY x DESC");
  for (const bad of ["x; DROP TABLE a", "a b c", "1=1 --", "x'", "", "a) OR (1=1"]) assert.throws(() => sql.raw(bad), /refused/, bad);
});
test("sql.ints drops anything that is not an integer; sql.contains escapes LIKE wildcards", () => {
  assert.deepEqual(sql`${sql.ints([1, 2.5, NaN, 3, "4" as unknown as number])}`.values, [[1, 3]]);
  assert.equal(sql.contains("50%_off\\"), "%50\\%\\_off\\\\%");
});

// ---- against PostgreSQL ----
test("db: injection attempts are stored as plain text, the schema is untouched", { skip: SKIP }, async () => {
  const { db } = await import("../src/lib/db"), evil = `${RUN}'); DROP TABLE "Tag"; --`;
  await db.exec(sql`INSERT INTO "Tag" ("key", "names", "slugs") VALUES (${evil}, ${sql.json({ uz: evil })}, ${sql.json({})})`);
  assert.equal((await db.one<{ key: string }>(sql`SELECT "key" FROM "Tag" WHERE "key" = ${evil}`)).key, evil);
  assert.ok(await db.maybe(sql`SELECT to_regclass('public."Tag"') AS t`)); assert.ok((await db.one<{ t: string | null }>(sql`SELECT to_regclass('public."Tag"')::text AS t`)).t, "table still exists");
  await db.exec(sql`DELETE FROM "Tag" WHERE "key" = ${evil}`);
});
test("db: types come back as the application expects (UTC timestamps, DATE, bigint, jsonb arrays, enums)", { skip: SKIP }, async () => {
  const { db } = await import("../src/lib/db"), when = new Date("2026-03-04T05:06:07.123Z");
  const u = await db.one<{ id: number }>(sql`INSERT INTO "User" ("email", "name", "passwordHash", "createdAt") VALUES (${`${RUN}-t@t.local`}, 'T', 'x', ${when}) RETURNING "id"`);
  const r = await db.one<{ createdAt: Date; updatedAt: Date; role: string; n: number; d: Date; arr: unknown }>(sql`SELECT "createdAt", "updatedAt", "role", count(*) OVER () AS n, DATE '2026-03-04' AS d, ${sql.json([1, "a", { b: 2 }])} AS arr FROM "User" WHERE "id" = ${u.id}`);
  assert.equal(r.createdAt.toISOString(), when.toISOString(), "a Date written is the same Date read back, whatever the server time zone");
  assert.ok(r.updatedAt instanceof Date && Math.abs(r.updatedAt.getTime() - Date.now()) < 60_000, "updatedAt default is UTC 'now'");
  assert.equal(r.role, "JOURNALIST"); assert.equal(typeof r.n, "number"); assert.equal(r.d.toISOString(), "2026-03-04T00:00:00.000Z"); assert.deepEqual(r.arr, [1, "a", { b: 2 }]);
  // enum ORDER BY follows declaration order (as before): SUPER_ADMIN sorts last ascending
  const order = await db.rows<{ r: string }>(sql`SELECT x.r::text AS r FROM (SELECT unnest(ARRAY['SUPER_ADMIN','JOURNALIST','ADMIN','EDITOR']::"Role"[]) AS r) x ORDER BY x.r`); assert.deepEqual(order.map((x) => x.r), ["JOURNALIST", "EDITOR", "ADMIN", "SUPER_ADMIN"]);
  await db.exec(sql`DELETE FROM "User" WHERE "id" = ${u.id}`);
});
test("db.tx: commits together, rolls back together, nested tx joins the outer one, errors are classified", { skip: SKIP }, async () => {
  const { db, isUnique, isForeignKey } = await import("../src/lib/db"), k = `${RUN}-tx`;
  await assert.rejects(() => db.tx(async (t) => { await t.exec(sql`INSERT INTO "Tag" ("key", "names", "slugs") VALUES (${k}, '{}', '{}')`); await t.tx(async (t2) => { await t2.exec(sql`INSERT INTO "Tag" ("key", "names", "slugs") VALUES (${k + "2"}, '{}', '{}')`); }); throw new Error("boom"); }), /boom/);
  assert.equal(await db.count(sql`SELECT count(*) FROM "Tag" WHERE "key" LIKE ${`${k}%`}`), 0, "everything rolled back");
  await db.tx(async (t) => { await t.exec(sql`INSERT INTO "Tag" ("key", "names", "slugs") VALUES (${k}, '{}', '{}')`); });
  assert.equal(await db.count(sql`SELECT count(*) FROM "Tag" WHERE "key" = ${k}`), 1, "committed");
  await db.exec(sql`INSERT INTO "Tag" ("key", "names", "slugs") VALUES (${k}, '{}', '{}')`).catch((e) => assert.ok(isUnique(e)));
  await db.exec(sql`INSERT INTO "ArticleImage" ("articleId", "mediaId", "position") VALUES (2000000000, 2000000000, 0)`).catch((e) => assert.ok(isForeignKey(e)));
  await db.exec(sql`DELETE FROM "Tag" WHERE "key" = ${k}`);
  await assert.rejects(() => db.one(sql`SELECT 1 WHERE FALSE`), /not found/);
});
test("db: a pool of parallel queries and transactions does not deadlock or leak connections", { skip: SKIP }, async () => {
  const { db } = await import("../src/lib/db");
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? db.tx(async (t) => t.count(sql`SELECT ${i}::int`)) : db.count(sql`SELECT ${i}::int`))));
  assert.deepEqual(rs, Array.from({ length: 40 }, (_, i) => i));
});
after(async () => { if (!SKIP) await (await import("../src/lib/db")).db.end(); });
