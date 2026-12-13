"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, sql } from "@/lib/db";
import type { BreakingNews } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { fromLocalInput } from "@/lib/time";

const S = z.object({ text: z.string().trim().min(1).max(240), sortOrder: z.coerce.number().int().min(0).max(9999).default(0) });
export async function saveBreaking(f: FormData) {
  const u = await requirePerm("breaking.manage"); const id = Number(f.get("id")) || 0, back = id ? `/admin/breaking?edit=${id}` : "/admin/breaking";
  const p = S.safeParse(Object.fromEntries(f)); if (!p.success) redirect(`${back}${id ? "&" : "?"}e=invalid`);
  const startsAt = fromLocalInput(String(f.get("startsAt") ?? "")) ?? new Date(), endsAt = fromLocalInput(String(f.get("endsAt") ?? ""));
  if (endsAt && endsAt <= startsAt) redirect(`${back}${id ? "&" : "?"}e=dates`);
  const articleId = Number(f.get("articleId")) || null;
  if (articleId && !(await db.maybe(sql`SELECT "id" FROM "Article" WHERE "id" = ${articleId}`))) redirect(`${back}${id ? "&" : "?"}e=invalid`);
  // one language: new items are Uzbek; an old item keeps whatever language it was stored with
  const prev = id ? await db.maybe<{ lang: string }>(sql`SELECT "lang" FROM "BreakingNews" WHERE "id" = ${id}`) : null;
  const lang = prev?.lang ?? "uz", active = f.get("active") === "on";
  if (id) await db.exec(sql`UPDATE "BreakingNews" SET "text" = ${p.data.text}, "sortOrder" = ${p.data.sortOrder}, "lang" = ${lang}, "startsAt" = ${startsAt}, "endsAt" = ${endsAt}, "articleId" = ${articleId}, "active" = ${active} WHERE "id" = ${id}`);
  else await db.exec(sql`INSERT INTO "BreakingNews" ("text", "sortOrder", "lang", "startsAt", "endsAt", "articleId", "active") VALUES (${p.data.text}, ${p.data.sortOrder}, ${lang}, ${startsAt}, ${endsAt}, ${articleId}, ${active})`);
  await logActivity(u.id, `breaking news ${id ? "updated" : "created"}: ${p.data.text.slice(0, 60)}`); redirect("/admin/breaking?ok=1");
}
export async function toggleBreaking(f: FormData) {
  const u = await requirePerm("breaking.manage"); const id = Number(f.get("id")), b = await db.maybe<BreakingNews>(sql`SELECT * FROM "BreakingNews" WHERE "id" = ${id}`); if (!b) redirect("/admin/breaking");
  await db.exec(sql`UPDATE "BreakingNews" SET "active" = ${!b.active} WHERE "id" = ${id}`); await logActivity(u.id, `breaking news ${b.active ? "deactivated" : "activated"}`); redirect("/admin/breaking?ok=1");
}
export async function deleteBreaking(f: FormData) {
  const u = await requirePerm("breaking.manage"); await db.exec(sql`DELETE FROM "BreakingNews" WHERE "id" = ${Number(f.get("id")) || 0}`).catch(() => {}); await logActivity(u.id, "breaking news deleted"); redirect("/admin/breaking?ok=1");
}
