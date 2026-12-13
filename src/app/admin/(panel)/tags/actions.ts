"use server";
import { redirect } from "next/navigation";
import { db, sql } from "@/lib/db";
import type { Tag } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { slugify } from "@/lib/slug";
import { readUz, buildUzSlugs, slugClash } from "@/lib/taxonomy";

const go = (q: string): never => redirect(`/admin/tags?${q}`);
export async function saveTag(f: FormData) {
  const u = await requirePerm("taxonomy.manage"); const id = Number(f.get("id")) || 0, back = id ? `edit=${id}&` : "";
  const prev = id ? await db.maybe<Tag>(sql`SELECT * FROM "Tag" WHERE "id" = ${id}`) : null; if (id && !prev) go("e=not_found");
  const names = readUz(f, "name", prev?.names, 80);
  if (!names.uz) go(`${back}e=names_required`);
  const slugs = buildUzSlugs(names.uz, String(f.get("slug_uz") ?? "").trim().slice(0, 100), prev?.slugs); if (!slugs) go(`${back}e=invalid`);
  const others = await db.rows<{ key: string; slugs: unknown }>(sql`SELECT "key", "slugs" FROM "Tag" ${id ? sql`WHERE "id" <> ${id}` : sql``}`);
  if (slugClash(slugs!, others)) go(`${back}e=slug_taken`);
  if (id) await db.exec(sql`UPDATE "Tag" SET "names" = ${sql.json(names)}, "slugs" = ${sql.json(slugs)} WHERE "id" = ${id}`);
  else { const key = slugify(names.uz); if (!key || (await db.maybe(sql`SELECT 1 FROM "Tag" WHERE "key" = ${key}`))) go("e=slug_taken"); await db.exec(sql`INSERT INTO "Tag" ("key", "names", "slugs") VALUES (${key}, ${sql.json(names)}, ${sql.json(slugs)})`); }
  await logActivity(u.id, `tag ${id ? "updated" : "created"}: ${names.uz}`); go("ok=1");
}
/** Removes the tag and its links to articles; the articles themselves are untouched. */
export async function deleteTag(f: FormData) {
  const u = await requirePerm("taxonomy.manage"); const id = Number(f.get("id"));
  if (!(await db.exec(sql`DELETE FROM "Tag" WHERE "id" = ${id}`))) go("e=not_found"); await logActivity(u.id, `tag #${id} deleted`); go("ok=deleted");
}
