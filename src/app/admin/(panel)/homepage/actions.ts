"use server";
import { redirect } from "next/navigation";
import { db, sql } from "@/lib/db";
import type { HomeSection, HomePick, HomeKind } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { DEFAULT_SECTIONS } from "@/lib/home";

function go(q: string): never { return redirect(`/admin/homepage?${q}`); }
const sections = () => db.rows<{ id: number }>(sql`SELECT "id" FROM "HomeSection" ORDER BY "sortOrder" ASC, "id" ASC`);
async function renumber(ids: number[]) { await db.tx(async (tx) => { for (const [i, id] of ids.entries()) await tx.exec(sql`UPDATE "HomeSection" SET "sortOrder" = ${i} WHERE "id" = ${id}`); }); }

export async function saveSection(f: FormData) {
  const u = await requirePerm("homepage.manage"); const id = Number(f.get("id"));
  const count = Math.max(1, Math.min(24, Number(f.get("count")) || 1));
  await db.exec(sql`UPDATE "HomeSection" SET "enabled" = ${f.get("enabled") === "on"}, "manual" = ${f.get("manual") === "on"}, "count" = ${count} WHERE "id" = ${id}`);
  await logActivity(u.id, `homepage section #${id} saved`); go("ok=1");
}
export async function moveSection(f: FormData) {
  const u = await requirePerm("homepage.manage"); const id = Number(f.get("id")), d = f.get("dir") === "up" ? -1 : 1;
  const l = (await sections()).map((x) => x.id), i = l.indexOf(id), j = i + d; if (i < 0 || j < 0 || j >= l.length) go("");
  [l[i], l[j]] = [l[j], l[i]]; await renumber(l); await logActivity(u.id, "homepage sections reordered"); go("ok=1");
}
export async function addCategorySection(f: FormData) {
  const u = await requirePerm("homepage.manage"); const categoryId = Number(f.get("categoryId"));
  if (!(await db.maybe(sql`SELECT 1 FROM "Category" WHERE "id" = ${categoryId}`))) go("e=not_found");
  if (await db.maybe(sql`SELECT 1 FROM "HomeSection" WHERE "kind" = 'CATEGORY' AND "categoryId" = ${categoryId}`)) go("e=duplicate");
  await db.exec(sql`INSERT INTO "HomeSection" ("kind", "categoryId", "count", "sortOrder") VALUES ('CATEGORY', ${categoryId}, 4, ${(await sections()).length})`); await logActivity(u.id, "homepage category section added"); go("ok=1");
}
export async function removeSection(f: FormData) {
  const u = await requirePerm("homepage.manage"); const id = Number(f.get("id"));
  const s = await db.maybe<HomeSection>(sql`SELECT * FROM "HomeSection" WHERE "id" = ${id}`); if (!s || s.kind !== "CATEGORY") go("e=forbidden");
  await db.exec(sql`DELETE FROM "HomeSection" WHERE "id" = ${id}`); await renumber((await sections()).map((x) => x.id)); await logActivity(u.id, "homepage section removed"); go("ok=1");
}
export async function addPick(f: FormData) {
  const u = await requirePerm("homepage.manage"); const sectionId = Number(f.get("sectionId")), articleId = Number(f.get("articleId"));
  const a = await db.maybe(sql`SELECT 1 FROM "Article" WHERE "id" = ${articleId} AND "status" = 'PUBLISHED'`); if (!a) go("e=trending_published_only");
  if (!(await db.maybe(sql`SELECT 1 FROM "HomePick" WHERE "sectionId" = ${sectionId} AND "articleId" = ${articleId}`))) {
    const n = await db.count(sql`SELECT count(*) FROM "HomePick" WHERE "sectionId" = ${sectionId}`); await db.exec(sql`INSERT INTO "HomePick" ("sectionId", "articleId", "position") VALUES (${sectionId}, ${articleId}, ${n})`);
    await db.exec(sql`UPDATE "HomeSection" SET "manual" = TRUE WHERE "id" = ${sectionId}`); await logActivity(u.id, "homepage pick added", articleId);
  }
  go(`ok=1&s=${sectionId}`);
}
export async function removePick(f: FormData) {
  const u = await requirePerm("homepage.manage"); const id = Number(f.get("id")); const p = await db.maybe<HomePick>(sql`SELECT * FROM "HomePick" WHERE "id" = ${id}`); if (!p) go("");
  await db.exec(sql`DELETE FROM "HomePick" WHERE "id" = ${id}`);
  const rest = await db.rows<HomePick>(sql`SELECT * FROM "HomePick" WHERE "sectionId" = ${p.sectionId} ORDER BY "position" ASC, "id" ASC`);
  await db.tx(async (tx) => { for (const [i, x] of rest.entries()) await tx.exec(sql`UPDATE "HomePick" SET "position" = ${i} WHERE "id" = ${x.id}`); }); await logActivity(u.id, "homepage pick removed", p.articleId); go(`ok=1&s=${p.sectionId}`);
}
export async function movePick(f: FormData) {
  await requirePerm("homepage.manage"); const id = Number(f.get("id")), d = f.get("dir") === "up" ? -1 : 1; const p = await db.maybe<HomePick>(sql`SELECT * FROM "HomePick" WHERE "id" = ${id}`); if (!p) go("");
  const l = await db.rows<HomePick>(sql`SELECT * FROM "HomePick" WHERE "sectionId" = ${p.sectionId} ORDER BY "position" ASC, "id" ASC`), i = l.findIndex((x) => x.id === id), j = i + d; if (j < 0 || j >= l.length) go(`s=${p.sectionId}`);
  [l[i], l[j]] = [l[j], l[i]]; await db.tx(async (tx) => { for (const [k, x] of l.entries()) await tx.exec(sql`UPDATE "HomePick" SET "position" = ${k} WHERE "id" = ${x.id}`); }); go(`ok=1&s=${p.sectionId}`);
}
/** Recreates any missing standard section (e.g. on a fresh database). */
export async function ensureDefaults() {
  await requirePerm("homepage.manage"); const have = await db.rows<{ kind: HomeKind; categoryId: number | null }>(sql`SELECT "kind", "categoryId" FROM "HomeSection"`); let order = have.length;
  for (const s of DEFAULT_SECTIONS) if (!have.some((h) => h.kind === s.kind && !h.categoryId)) await db.exec(sql`INSERT INTO "HomeSection" ("kind", "count", "sortOrder") VALUES (${s.kind}, ${s.count}, ${order++})`);
  go("ok=1");
}
