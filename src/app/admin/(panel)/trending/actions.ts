"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, sql } from "@/lib/db";
import type { Article } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

const safeBack = (b: FormDataEntryValue | null) => { const s = String(b ?? ""); return s.startsWith("/admin") ? s : "/admin/trending"; };
const ordered = () => db.rows<{ id: number }>(sql`SELECT "id" FROM "Article" WHERE "trending" ORDER BY "trendingOrder" ASC NULLS LAST, "publishedAt" DESC, "id" DESC`);
// Order bookkeeping only: it does not touch "updatedAt" (that is the time the CONTENT last changed).
async function renumber(list: number[]) { await db.tx(async (tx) => { for (const [i, id] of list.entries()) await tx.exec(sql`UPDATE "Article" SET "trendingOrder" = ${i + 1} WHERE "id" = ${id}`); }); }

/** Only editors choose Trending. Nothing is ever marked automatically, and only published articles qualify. */
export async function addTrending(f: FormData) {
  const u = await requirePerm("trending.manage"); const id = Number(f.get("articleId")), back = safeBack(f.get("back"));
  const a = await db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`);
  if (!a || a.status !== "PUBLISHED") redirect(`${back}${back.includes("?") ? "&" : "?"}e=trending_published_only`);
  if (!a.trending) { const list = (await ordered()).map((x) => x.id); await renumber([...list, id]); await db.exec(sql`UPDATE "Article" SET "trending" = TRUE WHERE "id" = ${id}`); await logActivity(u.id, "added to Trending", id); }
  revalidatePath("/admin/trending"); redirect(`${back}${back.includes("?") ? "&" : "?"}ok=1`);
}
export async function removeTrending(f: FormData) {
  const u = await requirePerm("trending.manage"); const id = Number(f.get("articleId")), back = safeBack(f.get("back"));
  await db.exec(sql`UPDATE "Article" SET "trending" = FALSE, "trendingOrder" = NULL WHERE "id" = ${id}`);
  await renumber((await ordered()).map((x) => x.id)); await logActivity(u.id, "removed from Trending", id);
  revalidatePath("/admin/trending"); redirect(`${back}${back.includes("?") ? "&" : "?"}ok=1`);
}
export async function moveTrending(f: FormData) {
  const u = await requirePerm("trending.manage"); const id = Number(f.get("articleId")), d = f.get("dir") === "up" ? -1 : 1;
  const list = (await ordered()).map((x) => x.id), i = list.indexOf(id), j = i + d;
  if (i < 0 || j < 0 || j >= list.length) redirect("/admin/trending");
  [list[i], list[j]] = [list[j], list[i]]; await renumber(list); await logActivity(u.id, `Trending order: moved ${d < 0 ? "up" : "down"}`, id);
  revalidatePath("/admin/trending"); redirect("/admin/trending?ok=1");
}
