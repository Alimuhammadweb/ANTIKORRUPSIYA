import { z } from "zod";
import { randomBytes } from "crypto";
import type { Lang } from "@prisma/client";
import { db } from "./db";
import type { Actor } from "./permissions";
import { canEditArticle, checkTransition, resolvePublishIntent, STATUSES, type Status } from "./workflow";
import { cleanDoc, docHasContent, EMPTY_DOC } from "./blocks";
import { slugify } from "./slug";
import { fromLocalInput } from "./time";

// The logic behind the "save article" and "change status" server actions. It lives here (not in the "use server" file) so it is never
// reachable as an endpoint of its own, and so it can be tested against a real database. The actions only add the session check, cache
// invalidation and the redirect.
export type Outcome = { to: string; code: string; kind: "e" | "ok"; revalidate?: string[] };
const fail = (to: string, code: string): Outcome => ({ to, code, kind: "e" });
const done = (to: string, code: string, revalidate: string[]): Outcome => ({ to, code, kind: "ok", revalidate });

const ids = (f: FormData, k: string) => [...new Set(f.getAll(k).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
const FORMATS = ["NEWS", "PHOTO_NEWS", "GALLERY", "INVESTIGATION", "VIDEO", "INTERVIEW", "ANNOUNCEMENT"] as const;
const Fields = z.object({
  title: z.string().trim().min(1).max(300), description: z.string().trim().max(800).default(""),
  format: z.enum(FORMATS).default("NEWS"), seoTitle: z.string().trim().max(200).default(""), seoDescription: z.string().trim().max(400).default(""),
});
const isUnique = (e: unknown) => (e as { code?: string })?.code === "P2002";
class Stale extends Error {} // the article changed status between reading it and writing it

// ---- Idempotency of "create": every new-article form carries its own random key (hidden field "formKey", generated when the form is rendered).
// The key is recorded together with the new article in ONE transaction, so a double click, a browser retry or a stale tab can never create a second
// article, and two articles with the same title (even from the same author, even seconds apart) never touch each other. The title plays no role.
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const claimName = (userId: number, key: string) => `article-form:${userId}:${key.toLowerCase()}`;
const CLAIM_TTL_MS = 14 * 24 * 3600 * 1000;
async function claimedArticle(userId: number, key: string): Promise<number> {
  const row = await db.platformSetting.findUnique({ where: { key: claimName(userId, key) } });
  const n = Number((row?.value as { articleId?: number } | null)?.articleId);
  return n > 0 ? n : 0;
}

/** One form, one language (Uzbek Cyrillic). A legacy post that only has another language keeps editing that one record. intent=publish saves and publishes (or submits for review when the user may not publish); intent=save only saves. */
export async function saveArticleCore(u: Actor, f: FormData, replayId = 0): Promise<Outcome> {
  const intent = f.get("intent") === "publish" ? "publish" : "save";
  let id = replayId || Number(f.get("articleId")) || 0;
  const where = () => `/admin/articles/${id || "new"}`;
  const p = Fields.safeParse(Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === "string")));
  if (!p.success) return fail(where(), p.error.issues[0].path[0] === "title" ? "title_required" : "invalid");
  const d = p.data; let lang: Lang = "uz";
  let doc = EMPTY_DOC; try { doc = cleanDoc(JSON.parse(String(f.get("doc") || "{}"))); } catch { return fail(where(), "invalid"); }
  if (!docHasContent(doc)) return fail(where(), "body_required");

  // CREATE and UPDATE are different operations. A new article is only ever created when the form says articleId=0; its key then decides whether it already exists.
  const rawKey = id ? "" : String(f.get("formKey") ?? ""), formKey = KEY.test(rawKey) ? rawKey : null;
  if (formKey) { const prior = await claimedArticle(u.id, formKey); if (prior) return saveArticleCore(u, f, prior); } // this form already created its article: treat the repeat as a save of that article

  const existing = id ? await db.article.findUnique({ where: { id } }) : null;
  if (id && !existing) return fail("/admin/articles", "not_found");
  if (existing) { const trs = await db.translation.findMany({ where: { articleId: id }, select: { lang: true } }); if (trs.length && !trs.some((x) => x.lang === "uz")) lang = trs[0].lang; }
  if (existing && !canEditArticle(u, existing)) return fail(where(), "forbidden");
  const catId = Number(f.get("categoryId")) || null, coverId = Number(f.get("coverId")) || null, tagIds = ids(f, "tagIds"), albumIds = ids(f, "albumIds");
  const [cat, cover, tags, album] = await Promise.all([
    catId ? db.category.findUnique({ where: { id: catId } }) : null, coverId ? db.media.findFirst({ where: { id: coverId, kind: "IMAGE" } }) : null,
    db.tag.findMany({ where: { id: { in: tagIds } }, select: { id: true } }), db.media.findMany({ where: { id: { in: albumIds }, kind: "IMAGE" }, select: { id: true } }),
  ]);
  if ((catId && !cat) || (coverId && !cover)) return fail(where(), "invalid");
  const albumOrdered = albumIds.filter((x) => album.some((a) => a.id === x));
  const expiresAt = fromLocalInput(String(f.get("expiresAt") ?? ""));

  // What the Publish button does is decided by the workflow (current status -> new status, role, permission, authorship), on the server, before anything is written.
  let goStatus: Status | null = null;
  if (intent === "publish") { const r = resolvePublishIntent(u, existing); if (!r.ok) return fail(where(), r.code); goStatus = r.to; }

  const slugBase = slugify(String(f.get("slug") || d.title)) || "post";
  const taken = (slug: string) => db.translation.findFirst({ where: { lang, slug, ...(id ? { NOT: { articleId: id } } : {}) } });
  let slug = slugBase; if (await taken(slug)) slug = `${slugBase}-${Date.now().toString(36).slice(-4)}`;
  const claim = formKey && !existing ? claimName(u.id, formKey) : null;
  const run = (slug: string) => db.$transaction(async (tx) => {
    const now = new Date();
    const shared = { format: d.format, categoryId: catId, coverId, expiresAt, tags: { set: tags.map((x) => ({ id: x.id })) },
      ...(goStatus ? { status: goStatus, ...(goStatus === "PUBLISHED" ? { publishedAt: existing?.publishedAt && existing.publishedAt <= now ? existing.publishedAt : now, reviewNote: null } : { submittedAt: now, reviewNote: null }) } : {}) };
    let a;
    if (existing) { // UPDATE: lock the row and make sure it still has the status the decision above was based on
      const held = await tx.article.updateMany({ where: { id, status: existing.status }, data: { updatedAt: now } });
      if (!held.count) throw new Stale();
      a = await tx.article.update({ where: { id }, data: shared });
    } else { // CREATE: record the form key in the same transaction (a second request with the same key fails on the unique key and is handled below)
      if (claim) await tx.platformSetting.create({ data: { key: claim, value: { articleId: 0 } } });
      a = await tx.article.create({ data: { ...shared, authorId: u.id, tags: { connect: tags.map((x) => ({ id: x.id })) } } });
      if (claim) {
        await tx.platformSetting.update({ where: { key: claim }, data: { value: { articleId: a.id } } });
        await tx.platformSetting.deleteMany({ where: { key: { startsWith: "article-form:" }, updatedAt: { lt: new Date(now.getTime() - CLAIM_TTL_MS) } } }); // old keys expire
      }
    }
    await tx.articleImage.deleteMany({ where: { articleId: a.id } });
    if (albumOrdered.length) await tx.articleImage.createMany({ data: albumOrdered.map((mediaId, position) => ({ articleId: a.id, mediaId, position })) });
    const t = { title: d.title, slug, description: d.description, blocks: doc as object, seoTitle: d.seoTitle || null, seoDescription: d.seoDescription || null };
    await tx.translation.upsert({ where: { articleId_lang: { articleId: a.id, lang } }, update: t, create: { ...t, articleId: a.id, lang } });
    if (goStatus === "PUBLISHED") await tx.telegramSubmission.updateMany({ where: { articleId: a.id }, data: { status: "PUBLISHED" } });
    await tx.activity.create({ data: { userId: u.id, action: `${existing ? "edited" : "created"} post${goStatus ? ` → ${goStatus}` : ""}`, articleId: a.id } });
    return a;
  });
  let article: Awaited<ReturnType<typeof run>> | null = null;
  try { article = await run(slug); } catch (e) {
    if (e instanceof Stale) return fail(where(), "bad_transition");
    if (isUnique(e)) {
      const prior = formKey && !existing ? await claimedArticle(u.id, formKey) : 0;
      if (prior) return saveArticleCore(u, f, prior); // lost a race against the request with the same form key: it created the article, this one is a repeat
      try { article = await run(`${slugBase}-${randomBytes(3).toString("hex")}`); } catch (e2) { if (e2 instanceof Stale) return fail(where(), "bad_transition"); console.error("saveArticle retry failed", e2); }
    } else console.error("saveArticle failed", e);
  }
  if (!article) return fail(where(), "save_failed");
  // do not trust the write: read the record back and make sure it is really in the database
  const saved = await db.translation.findUnique({ where: { articleId_lang: { articleId: article.id, lang } }, select: { title: true, article: { select: { status: true } } } });
  if (!saved || saved.title !== d.title || (goStatus && saved.article.status !== goStatus)) return fail(where(), "save_failed");
  const rv = ["/admin/articles", "/admin"];
  if (goStatus === "PUBLISHED") return done("/admin/articles", "post_published", rv);
  if (goStatus === "PENDING") return done("/admin/articles", "post_submitted", rv);
  id = article.id;
  return done(where(), existing ? "1" : "post_draft", rv);
}

const TG: Partial<Record<Status, string>> = { PUBLISHED: "PUBLISHED", REJECTED: "REJECTED", DRAFT: "DRAFTED", PENDING: "DRAFTED" };
/** Every status change except the save form goes through here: current status, requested status, role and permission are checked on the server (checkTransition), then the change and its audit-log entry are written together. */
export async function changeStatusCore(u: Actor, f: FormData): Promise<Outcome> {
  const id = Number(f.get("articleId")), to = String(f.get("to")) as Status;
  const where = f.get("back") === "list" ? "/admin/articles" : `/admin/articles/${id}`;
  const a = await db.article.findUnique({ where: { id }, include: { translations: { select: { title: true } } } });
  if (!a) return fail("/admin/articles", "not_found");
  if (!STATUSES.includes(to)) return fail(where, "bad_transition");
  const chk = checkTransition(u, a, to); if (!chk.ok) return fail(where, chk.code);
  if (["PENDING", "APPROVED", "PUBLISHED", "SCHEDULED"].includes(to) && !a.translations.some((x) => x.title.trim())) return fail(where, "need_translation");
  const now = new Date(); let publishedAt = a.publishedAt;
  if (to === "PUBLISHED") publishedAt = a.publishedAt && a.publishedAt <= now ? a.publishedAt : now;
  if (to === "SCHEDULED") { publishedAt = fromLocalInput(String(f.get("publishAt") ?? "")); if (!publishedAt || publishedAt <= now) return fail(where, "future_date"); }
  const note = to === "REJECTED" ? String(f.get("note") ?? "").trim().slice(0, 1000) || null : null;
  try {
    await db.$transaction(async (tx) => {
      const changed = await tx.article.updateMany({ where: { id, status: a.status }, data: { status: to, publishedAt, reviewNote: to === "REJECTED" ? note : to === "PENDING" ? null : a.reviewNote, submittedAt: to === "PENDING" ? now : a.submittedAt,
        ...(to !== "PUBLISHED" && to !== "SCHEDULED" ? { trending: false, trendingOrder: null } : {}) } }); // only if the status is still the one that was checked
      if (!changed.count) throw new Stale();
      await tx.activity.create({ data: { userId: u.id, action: `status ${a.status} → ${to}${note ? ` (${note.slice(0, 80)})` : ""}`, articleId: id } });
      if (TG[to]) await tx.telegramSubmission.updateMany({ where: { articleId: id }, data: { status: TG[to]! } });
    });
  } catch (e) { if (e instanceof Stale) return fail(where, "bad_transition"); throw e; }
  return { to: where, kind: "ok", code: to === "PUBLISHED" ? "post_published" : to === "DRAFT" && a.status === "PUBLISHED" ? "unpublished" : "status_changed", revalidate: ["/admin/articles", `/admin/articles/${id}`] };
}
