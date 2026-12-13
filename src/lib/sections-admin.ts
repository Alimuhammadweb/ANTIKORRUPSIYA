import { db, sql, isUnique } from "./db";
import type { EditorialSection } from "./types";
import { can, type Actor } from "./permissions";
import { slugify } from "./slug";
import { logActivity } from "./activity";
import { readAllLocales, buildAllSlugs, slugClash } from "./taxonomy";
import type { Outcome } from "./article-save";

const LIST = "/admin/sections";
const fail = (to: string, code: string): Outcome => ({ to, code, kind: "e" });

/** Create / update an editorial section (investigation, public appeals, fact-check, official relations, "Natija bor!", author's tribune ...). Needs taxonomy.manage. */
export async function saveSectionCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "taxonomy.manage")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, back = id ? `${LIST}?edit=${id}` : `${LIST}?new=1`;
  const prev = id ? await db.maybe<EditorialSection>(sql`SELECT * FROM "EditorialSection" WHERE "id" = ${id}`) : null; if (id && !prev) return fail(LIST, "not_found");
  const names = readAllLocales(f, "name", prev?.names, 120), descriptions = readAllLocales(f, "desc", prev?.descriptions, 600);
  if (!names.uz) return fail(back, "names_required");
  const slugs = buildAllSlugs(f, names, prev?.slugs); if (!slugs) return fail(back, "invalid");
  const others = await db.rows<{ key: string; slugs: unknown }>(sql`SELECT "key", "slugs" FROM "EditorialSection" ${id ? sql`WHERE "id" <> ${id}` : sql``}`);
  if (slugClash(slugs, others)) return fail(back, "slug_taken");
  const order = Math.max(0, Math.min(9999, Math.trunc(Number(f.get("order")) || 0))), active = f.get("active") === "on";
  try {
    if (id) await db.exec(sql`UPDATE "EditorialSection" SET "names" = ${sql.json(names)}, "slugs" = ${sql.json(slugs)}, "descriptions" = ${sql.json(descriptions)}, "order" = ${order}, "active" = ${active} WHERE "id" = ${id}`);
    else {
      const key = slugify(String(f.get("key") || names.uz)); if (!key) return fail(back, "invalid");
      if (await db.maybe(sql`SELECT 1 FROM "EditorialSection" WHERE "key" = ${key}`)) return fail(back, "slug_taken");
      await db.exec(sql`INSERT INTO "EditorialSection" ("key", "kind", "names", "slugs", "descriptions", "order", "active") VALUES (${key}, 'EDITORIAL', ${sql.json(names)}, ${sql.json(slugs)}, ${sql.json(descriptions)}, ${order}, ${active})`);
    }
  } catch (e) { return fail(back, isUnique(e) ? "slug_taken" : "save_failed"); }
  await logActivity(u.id, `section ${id ? "updated" : "created"}: ${names.uz}`);
  return { to: `${LIST}?ok=1`, code: "1", kind: "ok", revalidate: [LIST] };
}

/** Deleting a section only removes its labels from articles (the join rows); the articles themselves are never touched. */
export async function deleteSectionCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "taxonomy.manage")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, s = await db.maybe<EditorialSection & { articles: number }>(sql`SELECT s.*, (SELECT count(*) FROM "_ArticleToEditorialSection" x WHERE x."B" = s."id") AS "articles" FROM "EditorialSection" s WHERE s."id" = ${id}`);
  if (!s) return fail(LIST, "not_found");
  await db.exec(sql`DELETE FROM "EditorialSection" WHERE "id" = ${id}`);
  if (await db.count(sql`SELECT count(*) FROM "EditorialSection" WHERE "id" = ${id}`)) return fail(LIST, "delete_failed");
  await logActivity(u.id, `section deleted: ${s.key} (${s.articles} articles un-labelled, none deleted)`);
  return { to: `${LIST}?ok=deleted`, code: "deleted", kind: "ok", revalidate: [LIST] };
}
