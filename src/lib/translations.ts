import { db, sql } from "./db";
import type { Article, Lang, Translation } from "./types";
import { LANGS, isLang, type L } from "./locales";
import { can, type Actor } from "./permissions";
import { canEditArticle } from "./workflow";
import { docHasContent, toDoc } from "./blocks";
import type { Outcome } from "./article-save";

/** Language-version states an editor sees: NONE (no version at all) + the four stored states. A missing version is never shown as ready. */
export const TR_STATUSES = ["DRAFT", "REVIEW", "PUBLISHED", "ARCHIVED"] as const;
export type TrStatus = (typeof TR_STATUSES)[number];
export type TrState = TrStatus | "NONE";
export const isTrStatus = (s: unknown): s is TrStatus => (TR_STATUSES as readonly unknown[]).includes(s);
/** One state per language for one article ("group"): the six indicators of the admin list and of the translations panel. */
export function trMatrix(rows: { lang: string; status: string }[]): Record<L, TrState> {
  return Object.fromEntries(LANGS.map((l) => { const r = rows.find((x) => x.lang === l); return [l, r && isTrStatus(r.status) ? r.status : "NONE"]; })) as Record<L, TrState>;
}
const mayPublish = (u: Actor) => can(u, "article.publish") || !!u.canPublish;

/** Which status a saved language version gets. Publishing the article publishes the version that is saved with it; everything else keeps what is stored, or starts as DRAFT.
 *  PUBLISHED needs publish rights, ARCHIVED needs archive rights, DRAFT / REVIEW are free. */
export function resolveTrStatus(u: Actor, o: { requested: string; current: TrStatus | null; goStatus: string | null }): { ok: true; status: TrStatus } | { ok: false; code: string } {
  if (o.goStatus === "PUBLISHED") return { ok: true, status: "PUBLISHED" };
  if (o.goStatus === "PENDING") return { ok: true, status: o.current && o.current !== "DRAFT" ? o.current : "REVIEW" };
  if (isTrStatus(o.requested)) {
    if (o.requested === "PUBLISHED" && !mayPublish(u)) return { ok: false, code: "forbidden" };
    if (o.requested === "ARCHIVED" && !can(u, "article.archive")) return { ok: false, code: "forbidden" };
    return { ok: true, status: o.requested };
  }
  return { ok: true, status: o.current ?? "DRAFT" };
}

const fail = (to: string, code: string): Outcome => ({ to, code, kind: "e" });
const edit = (id: number, lang: string) => `/admin/articles/${id}?lang=${lang}`;
const rv = (id: number) => ["/admin/articles", `/admin/articles/${id}`, "/admin"];

/** Change the status of ONE language version (Draft / Review / Published / Archived). Other languages are never touched. */
export async function setTranslationStatusCore(u: Actor, f: FormData): Promise<Outcome> {
  const id = Number(f.get("articleId")) || 0, langRaw = String(f.get("lang") ?? ""), to = String(f.get("to") ?? "");
  if (!isLang(langRaw) || !isTrStatus(to)) return fail("/admin/articles", "invalid");
  const lang: Lang = langRaw, back = edit(id, lang);
  const a = await db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`);
  if (!a) return fail("/admin/articles", "not_found");
  if (!canEditArticle(u, a)) return fail(back, "forbidden");
  const tr = await db.maybe<Translation>(sql`SELECT * FROM "Translation" WHERE "articleId" = ${id} AND "lang" = ${lang}`); if (!tr) return fail(back, "not_found");
  const r = resolveTrStatus(u, { requested: to, current: tr.status as TrStatus, goStatus: null }); if (!r.ok) return fail(back, r.code);
  if ((r.status === "PUBLISHED" || r.status === "REVIEW") && (!tr.title.trim() || !docHasContent(toDoc(tr.blocks)))) return fail(back, "need_translation"); // an empty version is never "ready"
  const now = new Date();
  await db.tx(async (tx) => {
    await tx.exec(sql`UPDATE "Translation" SET "status" = ${r.status}, "publishedAt" = ${r.status === "PUBLISHED" ? tr.publishedAt ?? now : tr.publishedAt} WHERE "articleId" = ${id} AND "lang" = ${lang}`);
    await tx.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (${u.id}, ${`translation ${lang}: ${tr.status} → ${r.status}`}, ${id})`);
  });
  return { to: back, code: "tr_status_changed", kind: "ok", revalidate: rv(id) };
}

/** Link an existing, separate article (one that has exactly one language version) into this article's translation group.
 *  The version MOVES to this group; the emptied source article is ARCHIVED (never deleted), so nothing is lost and the step can be reversed with "unlink". */
export async function linkTranslationCore(u: Actor, f: FormData): Promise<Outcome> {
  const id = Number(f.get("articleId")) || 0, sourceId = Number(f.get("sourceId")) || 0, back = `/admin/articles/${id}`;
  if (!can(u, "article.editAny")) return fail(back, "forbidden");
  if (!id || !sourceId || id === sourceId) return fail(back, "invalid");
  const [target, source, targetLangs, sourceTrs] = await Promise.all([
    db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`), db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${sourceId}`),
    db.rows<{ lang: Lang }>(sql`SELECT "lang" FROM "Translation" WHERE "articleId" = ${id}`), db.rows<Translation>(sql`SELECT * FROM "Translation" WHERE "articleId" = ${sourceId} ORDER BY "id"`),
  ]);
  if (!target || !source) return fail("/admin/articles", "not_found");
  if (sourceTrs.length !== 1) return fail(back, "link_not_single");
  const tr = sourceTrs[0];
  if (targetLangs.some((x) => x.lang === tr.lang)) return fail(edit(id, tr.lang), "link_lang_taken");
  try {
    await db.tx(async (tx) => {
      const moved = await tx.exec(sql`UPDATE "Translation" SET "articleId" = ${id} WHERE "id" = ${tr.id} AND "articleId" = ${sourceId}`);
      if (!moved) throw new Error("race");
      await tx.exec(sql`UPDATE "Article" SET "status" = 'ARCHIVED', "trending" = FALSE, "trendingOrder" = NULL, "updatedAt" = ${new Date()} WHERE "id" = ${sourceId}`);
      await tx.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (${u.id}, ${`linked ${tr.lang} version from #${sourceId}`}, ${id}), (${u.id}, ${`${tr.lang} version moved to #${id}; archived`}, ${sourceId})`);
    });
  } catch { return fail(back, "save_failed"); }
  return { to: edit(id, tr.lang), code: "translation_linked", kind: "ok", revalidate: [...rv(id), `/admin/articles/${sourceId}`] };
}

/** Undo a link: the language version leaves the group and becomes an article of its own (draft; format, category, cover and author are copied). */
export async function unlinkTranslationCore(u: Actor, f: FormData): Promise<Outcome> {
  const id = Number(f.get("articleId")) || 0, langRaw = String(f.get("lang") ?? ""), back = `/admin/articles/${id}`;
  if (!can(u, "article.editAny")) return fail(back, "forbidden");
  if (!isLang(langRaw)) return fail(back, "invalid");
  const lang: Lang = langRaw, a = await db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`);
  if (!a) return fail("/admin/articles", "not_found");
  const langs = await db.rows<{ lang: Lang }>(sql`SELECT "lang" FROM "Translation" WHERE "articleId" = ${id}`);
  if (langs.length < 2 || !langs.some((x) => x.lang === lang)) return fail(back, "unlink_last");
  let newId = 0;
  try {
    await db.tx(async (tx) => {
      const n = await tx.one<{ id: number }>(sql`INSERT INTO "Article" ("format", "categoryId", "coverId", "authorId", "status") VALUES (${a.format}, ${a.categoryId}, ${a.coverId}, ${a.authorId}, 'DRAFT') RETURNING "id"`);
      const moved = await tx.exec(sql`UPDATE "Translation" SET "articleId" = ${n.id} WHERE "articleId" = ${id} AND "lang" = ${lang}`);
      if (!moved) throw new Error("race");
      newId = n.id;
      await tx.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (${u.id}, ${`${lang} version split off to #${n.id}`}, ${id}), (${u.id}, ${`created from ${lang} version of #${id}`}, ${n.id})`);
    });
  } catch { return fail(back, "save_failed"); }
  return { to: edit(newId, lang), code: "translation_unlinked", kind: "ok", revalidate: [...rv(id), `/admin/articles/${newId}`] };
}
