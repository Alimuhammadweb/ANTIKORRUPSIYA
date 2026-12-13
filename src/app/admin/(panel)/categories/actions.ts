"use server";
import { redirect } from "next/navigation";
import { db, sql } from "@/lib/db";
import type { Category } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { slugify } from "@/lib/slug";
import { readAllLocales, buildAllSlugs, slugClash } from "@/lib/taxonomy";

const go = (q: string): never => redirect(`/admin/categories?${q}`);
export async function saveCategory(f: FormData) {
  const u = await requirePerm("taxonomy.manage"); const id = Number(f.get("id")) || 0, back = id ? `edit=${id}&` : "new=1&";
  const prev = id ? await db.maybe<Category>(sql`SELECT * FROM "Category" WHERE "id" = ${id}`) : null; if (id && !prev) go("e=not_found");
  const names = readAllLocales(f, "name", prev?.names), descriptions = readAllLocales(f, "desc", prev?.descriptions, 600);
  if (!names.uz) go(`${back}e=names_required`);
  const slugs = buildAllSlugs(f, names, prev?.slugs); if (!slugs) go(`${back}e=invalid`);
  const others = await db.rows<{ key: string; slugs: unknown }>(sql`SELECT "key", "slugs" FROM "Category" ${id ? sql`WHERE "id" <> ${id}` : sql``}`);
  if (slugClash(slugs!, others)) go(`${back}e=slug_taken`);
  const order = Math.max(0, Math.min(9999, Number(f.get("order")) || 0)), active = f.get("active") === "on";
  if (id) { await db.exec(sql`UPDATE "Category" SET "names" = ${sql.json(names)}, "slugs" = ${sql.json(slugs)}, "descriptions" = ${sql.json(descriptions)}, "order" = ${order}, "active" = ${active} WHERE "id" = ${id}`); }
  else {
    const key = slugify(String(f.get("key") || names.uz)); if (!key) go(`${back}e=invalid`);
    if (await db.maybe(sql`SELECT 1 FROM "Category" WHERE "key" = ${key}`)) go(`${back}e=slug_taken`);
    await db.exec(sql`INSERT INTO "Category" ("key", "names", "slugs", "descriptions", "order", "active") VALUES (${key}, ${sql.json(names)}, ${sql.json(slugs)}, ${sql.json(descriptions)}, ${order}, ${active})`);
  }
  await logActivity(u.id, `category ${id ? "updated" : "created"}: ${names.uz}`); go("ok=1");
}
/** Refuses while articles use the category, so no article is left pointing at nothing. Deactivate instead. */
export async function deleteCategory(f: FormData) {
  const u = await requirePerm("taxonomy.manage"); const id = Number(f.get("id"));
  if (await db.count(sql`SELECT count(*) FROM "Article" WHERE "categoryId" = ${id}`)) go("e=category_in_use");
  if (!(await db.exec(sql`DELETE FROM "Category" WHERE "id" = ${id}`))) go("e=not_found"); await logActivity(u.id, `category #${id} deleted`); go("ok=deleted");
}
