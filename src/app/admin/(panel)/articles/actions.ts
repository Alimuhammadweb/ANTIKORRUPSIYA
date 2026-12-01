"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { saveArticleCore, changeStatusCore, type Outcome } from "@/lib/article-save";
import { setTranslationStatusCore, linkTranslationCore, unlinkTranslationCore } from "@/lib/translations";

const bounce = (to: string, code: string, kind: "e" | "ok" = "e"): never => redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${code}`);
const finish = (r: Outcome): never => { for (const path of r.revalidate ?? []) revalidatePath(path); return bounce(r.to, r.code, r.kind); };

// The rules live in @/lib/article-save (testable, never exposed as an endpoint); the actions add the session check, cache refresh and redirect.
export async function saveArticle(f: FormData) { return finish(await saveArticleCore(await requirePerm("article.create"), f)); }
export async function changeStatus(f: FormData) { return finish(await changeStatusCore(await requirePerm("article.create"), f)); }

export async function setTranslationStatus(f: FormData) { return finish(await setTranslationStatusCore(await requirePerm("article.create"), f)); }
export async function linkTranslation(f: FormData) { return finish(await linkTranslationCore(await requirePerm("article.create"), f)); }
export async function unlinkTranslation(f: FormData) { return finish(await unlinkTranslationCore(await requirePerm("article.create"), f)); }

export async function deleteArticle(f: FormData) {
  const u = await requirePerm("article.delete"); const id = Number(f.get("articleId")), list = "/admin/articles";
  const a = await db.article.findUnique({ where: { id }, include: { translations: { select: { title: true }, take: 1 } } });
  if (!a) return bounce(list, "not_found");
  try { await db.article.delete({ where: { id } }); } catch (e) { console.error("deleteArticle failed", e); return bounce(list, "delete_failed"); } // cascades translations, album, views, home picks, Telegram marker; breaking-news links are cleared
  if (await db.article.count({ where: { id } })) return bounce(list, "delete_failed"); // verify it is really gone
  await logActivity(u.id, `deleted post "${a.translations[0]?.title ?? id}"`, id);
  revalidatePath(list); revalidatePath("/admin");
  return bounce(list, "deleted", "ok");
}
