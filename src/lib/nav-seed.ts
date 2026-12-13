import { sql, type Db } from "./db";
import type { Category, EditorialSection } from "./types";
import { LANGS, type L } from "./locales";
import { RUBRICS, SECTIONS, fullNames, fullSlugs } from "./rubrics";

type Loc = Partial<Record<L, string>>;
/** Existing non-empty values always win; only missing languages are filled. Re-running never changes what an editor has already written. */
export const fillMissing = (existing: unknown, wanted: Record<L, string>): Record<string, string> => {
  const old = ((existing && typeof existing === "object" ? existing : {}) as Loc), out: Record<string, string> = { ...(old as Record<string, string>) };
  for (const l of LANGS) if (!(typeof old[l] === "string" && old[l]!.trim())) out[l] = wanted[l];
  return out;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export type SeedReport = { categoriesCreated: string[]; categoriesUpdated: string[]; sectionsCreated: string[]; sectionsUpdated: string[]; slugSkipped: string[] };

/** Idempotent: creates the 15 rubrics and the 5 editorial sections by their unique `key`; existing rows are only completed, never overwritten, deactivated or deleted. */
export async function seedNavigation(db: Db): Promise<SeedReport> {
  const rep: SeedReport = { categoriesCreated: [], categoriesUpdated: [], sectionsCreated: [], sectionsUpdated: [], slugSkipped: [] };
  const baseOrder = 100; // new rubrics sort after any older categories in the admin lists; the public menu uses the editors' order from rubrics.ts
  const catRows = await db.rows<Pick<Category, "key" | "slugs">>(sql`SELECT "key", "slugs" FROM "Category"`);
  const taken = (key: string, l: L, slug: string) => catRows.some((c) => c.key !== key && (((c.slugs as Loc | null)?.[l]) ?? c.key) === slug);
  for (const [i, r] of RUBRICS.entries()) {
    const names = fullNames(r.names), slugs = fullSlugs(names), cur = await db.maybe<Category>(sql`SELECT * FROM "Category" WHERE "key" = ${r.key}`);
    // a slug already used by a different category in the same language is never reused (it would make one of the two pages unreachable)
    for (const l of LANGS) if (taken(r.key, l, slugs[l])) { rep.slugSkipped.push(`${r.key}:${l}`); slugs[l] = `${slugs[l]}-${r.key}`; }
    if (!cur) { await db.exec(sql`INSERT INTO "Category" ("key", "order", "active", "names", "slugs", "descriptions") VALUES (${r.key}, ${baseOrder + i}, TRUE, ${sql.json(names)}, ${sql.json(slugs)}, '{}'::jsonb)`); rep.categoriesCreated.push(r.key); continue; }
    const n2 = fillMissing(cur.names, names), s2 = fillMissing(cur.slugs, slugs);
    if (!same(n2, cur.names) || !same(s2, cur.slugs)) { await db.exec(sql`UPDATE "Category" SET "names" = ${sql.json(n2)}, "slugs" = ${sql.json(s2)} WHERE "key" = ${r.key}`); rep.categoriesUpdated.push(r.key); }
  }
  for (const [i, s] of SECTIONS.entries()) {
    const names = fullNames(s.names), slugs = fullSlugs(names), cur = await db.maybe<EditorialSection>(sql`SELECT * FROM "EditorialSection" WHERE "key" = ${s.key}`);
    if (!cur) { await db.exec(sql`INSERT INTO "EditorialSection" ("key", "kind", "order", "active", "names", "slugs", "descriptions") VALUES (${s.key}, 'EDITORIAL', ${i + 1}, TRUE, ${sql.json(names)}, ${sql.json(slugs)}, '{}'::jsonb)`); rep.sectionsCreated.push(s.key); continue; }
    const n2 = fillMissing(cur.names, names), s2 = fillMissing(cur.slugs, slugs);
    if (!same(n2, cur.names) || !same(s2, cur.slugs)) { await db.exec(sql`UPDATE "EditorialSection" SET "names" = ${sql.json(n2)}, "slugs" = ${sql.json(s2)} WHERE "key" = ${s.key}`); rep.sectionsUpdated.push(s.key); }
  }
  return rep;
}
