import { db, sql } from "./db";
// Atomic fixed window kept in PostgreSQL, so limits hold across every server instance. One statement, so it is safe through a pooler too.
// Times are compared in UTC (the column is TIMESTAMP without time zone), independent of the session time zone.
export async function limited(key: string, max: number, windowMs: number) {
  const sec = windowMs / 1000;
  const r = await db.one<{ count: number }>(sql`
    INSERT INTO "RateLimit" ("key", "count", "windowStart") VALUES (${key}, 1, timezone('UTC', now()))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < timezone('UTC', now()) - (${sec}::double precision * interval '1 second') THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < timezone('UTC', now()) - (${sec}::double precision * interval '1 second') THEN timezone('UTC', now()) ELSE "RateLimit"."windowStart" END
    RETURNING "count"`);
  return r.count > max;
}
