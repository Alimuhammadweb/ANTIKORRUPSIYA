import { z } from "zod";
import { randomBytes } from "crypto";
import { db, sql, isUnique, type Sql } from "./db";
import type { Article, Lang, Translation } from "./types";
import type { Actor } from "./permissions";
import { canEditArticle, checkTransition, resolvePublishIntent, STATUSES, type Status } from "./workflow";
import { cleanDoc, docHasContent, EMPTY_DOC } from "./blocks";
import { slugify } from "./slug";
import { fromLocalInput } from "./time";
import { isLang } from "./locales";
import { resolveTrStatus, type TrStatus } from "./translations";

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
class Stale extends Error {} // the article changed status between reading it and writing it

// ---- Idempotency of "create": every new-article form carries its own random key (hidden field "formKey", generated when the form is rendered).
// The key is recorded together with the new article in ONE transaction, so a double click, a browser retry or a stale tab can never create a second
// article, and two articles with the same title (even from the same author, even seconds apart) never touch each other. The title plays no role.
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const claimName = (userId: number, key: string) => `article-form:${userId}:${key.toLowerCase()}`;
const CLAIM_TTL_MS = 14 * 24 * 3600 * 1000;
async function claimedArticle(userId: number, key: string): Promise<number> {
  const row = await db.maybe<{ value: unknown }>(sql`SELECT "value" FROM "PlatformSetting" WHERE "key" = ${claimName(userId, key)}`);
  const n = Number((row?.value as { articleId?: number } | null)?.articleId);
  return n > 0 ? n : 0;
}

/** One form edits ONE language version (field `lang`; without it: Uzbek Cyrillic, and a legacy post that only has another language keeps editing that record). Saving one language never touches the text of another. intent=publish saves and publishes (or submits for review when the user may not publish); intent=save only saves. */
export async function saveArticleCore(u: Actor, f: FormData, replayId = 0): Promise<Outcome> {
  const intent = f.get("intent") === "publish" ? "publish" : "save";
  let id = replayId || Number(f.get("articleId")) || 0;
  const askedLang = String(f.get("lang") ?? ""); let lang: Lang = "uz";
  const where = () => `/admin/articles/${id || "new"}${isLang(askedLang) ? `?lang=${isLang(askedLang) ? askedLang : "uz"}` : ""}`;
  const p = Fields.safeParse(Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === "string")));
  if (!p.success) return fail(where(), p.error.issues[0].path[0] === "title" ? "title_required" : "invalid");
  const d = p.data;
  let doc = EMPTY_DOC; try { doc = cleanDoc(JSON.parse(String(f.get("doc") || "{}"))); } catch { return fail(where(), "invalid"); }
  if (!docHasContent(doc)) return fail(where(), "body_required");

  // CREATE and UPDATE are different operations. A new article is only ever created when the form says articleId=0; its key then decides whether it already exists.
  const rawKey = id ? "" : String(f.get("formKey") ?? ""), formKey = KEY.test(rawKey) ? rawKey : null;
  if (formKey) { const prior = await claimedArticle(u.id, formKey); if (prior) return saveArticleCore(u, f, prior); } // this form already created its article: treat the repeat as a save of that article

  const existing = id ? await db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`) : null;
  if (id && !existing) return fail("/admin/articles", "not_found");
  if (isLang(askedLang)) lang = askedLang;
  else if (existing) { const trs = await db.rows<{ lang: Lang }>(sql`SELECT "lang" FROM "Translation" WHERE "articleId" = ${id} ORDER BY "id"`); if (trs.length && !trs.some((x) => x.lang === "uz")) lang = trs[0].lang; }
  if (existing && !canEditArticle(u, existing)) return fail(where(), "forbidden");
  const catId = Number(f.get("categoryId")) || null, coverId = Number(f.get("coverId")) || null, tagIds = ids(f, "tagIds"), albumIds = ids(f, "albumIds");
  const [cat, cover, tags, album] = await Promise.all([
    catId ? db.maybe(sql`SELECT "id" FROM "Category" WHERE "id" = ${catId}`) : null, coverId ? db.maybe(sql`SELECT "id" FROM "Media" WHERE "id" = ${coverId} AND "kind" = 'IMAGE'`) : null,
    db.rows<{ id: number }>(sql`SELECT "id" FROM "Tag" WHERE "id" = ANY(${sql.ints(tagIds)})`), db.rows<{ id: number }>(sql`SELECT "id" FROM "Media" WHERE "id" = ANY(${sql.ints(albumIds)}) AND "kind" = 'IMAGE'`),
  ]);
  if ((catId && !cat) || (coverId && !cover)) return fail(where(), "invalid");
  const albumOrdered = albumIds.filter((x) => album.some((a) => a.id === x));
  // editorial sections and special projects: only touched when the form says so (marker fields), so old forms / the bot never clear them
  const syncSections = f.get("syncSections") === "1", syncProjects = f.get("syncProjects") === "1";
  const [secs, projs] = await Promise.all([
    syncSections ? db.rows<{ id: number }>(sql`SELECT "id" FROM "EditorialSection" WHERE "id" = ANY(${sql.ints(ids(f, "sectionIds"))})`) : [],
    syncProjects ? db.rows<{ id: number }>(sql`SELECT "id" FROM "SpecialProject" WHERE "id" = ANY(${sql.ints(ids(f, "projectIds"))})`) : [],
  ]);
  const curTr = existing ? await db.maybe<Translation>(sql`SELECT * FROM "Translation" WHERE "articleId" = ${id} AND "lang" = ${lang}`) : null;
  const expiresAt = fromLocalInput(String(f.get("expiresAt") ?? ""));

  // What the Publish button does is decided by the workflow (current status -> new status, role, permission, authorship), on the server, before anything is written.
  let goStatus: Status | null = null;
  if (intent === "publish") { const r = resolvePublishIntent(u, existing); if (!r.ok) return fail(where(), r.code); goStatus = r.to; }

  const trSt = resolveTrStatus(u, { requested: String(f.get("trStatus") ?? ""), current: (curTr?.status as TrStatus | undefined) ?? null, goStatus });
  if (!trSt.ok) return fail(where(), trSt.code);
  const slugBase = slugify(String(f.get("slug") || d.title)) || "post";
  const taken = (slug: string) => db.maybe(sql`SELECT 1 FROM "Translation" WHERE "lang" = ${lang} AND "slug" = ${slug} ${id ? sql`AND "articleId" <> ${id}` : sql``} LIMIT 1`);
  let slug = slugBase; if (await taken(slug)) slug = `${slugBase}-${Date.now().toString(36).slice(-4)}`;
  const claim = formKey && !existing ? claimName(u.id, formKey) : null;
  const run = (slug: string) => db.tx(async (tx) => {
    const now = new Date();
    const publishedAt = existing?.publishedAt && existing.publishedAt <= now ? existing.publishedAt : now;
    let aId: number;
    if (existing) { // UPDATE in ONE statement that also requires the status the decision above was based on: if the article changed meanwhile, nothing is written
      const sets: Sql[] = [sql`"format" = ${d.format}`, sql`"categoryId" = ${catId}`, sql`"coverId" = ${coverId}`, sql`"expiresAt" = ${expiresAt}`, sql`"updatedAt" = ${now}`];
      if (goStatus) sets.push(sql`"status" = ${goStatus}`, ...(goStatus === "PUBLISHED" ? [sql`"publishedAt" = ${publishedAt}`] : [sql`"submittedAt" = ${now}`]), sql`"reviewNote" = NULL`);
      const held = await tx.exec(sql`UPDATE "Article" SET ${sql.join(sets)} WHERE "id" = ${id} AND "status" = ${existing.status}`);
      if (!held) throw new Stale();
      aId = id;
      await tx.exec(sql`DELETE FROM "_ArticleToTag" WHERE "A" = ${aId}`);
      if (syncSections) await tx.exec(sql`DELETE FROM "_ArticleToEditorialSection" WHERE "A" = ${aId}`);
    } else { // CREATE: record the form key in the same transaction (a second request with the same key fails on the unique key and is handled below)
      if (claim) await tx.exec(sql`INSERT INTO "PlatformSetting" ("key", "value", "updatedAt") VALUES (${claim}, ${sql.json({ articleId: 0 })}, ${now})`);
      const a = await tx.one<{ id: number }>(sql`INSERT INTO "Article" ("format", "categoryId", "coverId", "expiresAt", "authorId", "status", "publishedAt", "submittedAt", "reviewNote", "updatedAt")
        VALUES (${d.format}, ${catId}, ${coverId}, ${expiresAt}, ${u.id}, ${goStatus ?? "DRAFT"}, ${goStatus === "PUBLISHED" ? publishedAt : null}, ${goStatus && goStatus !== "PUBLISHED" ? now : null}, NULL, ${now}) RETURNING "id"`);
      aId = a.id;
      if (claim) {
        await tx.exec(sql`UPDATE "PlatformSetting" SET "value" = ${sql.json({ articleId: aId })}, "updatedAt" = ${now} WHERE "key" = ${claim}`);
        await tx.exec(sql`DELETE FROM "PlatformSetting" WHERE "key" LIKE 'article-form:%' AND "updatedAt" < ${new Date(now.getTime() - CLAIM_TTL_MS)}`); // old keys expire
      }
    }
    if (tags.length) await tx.exec(sql`INSERT INTO "_ArticleToTag" ("A", "B") SELECT ${aId}, unnest(${sql.ints(tags.map((x) => x.id))}) ON CONFLICT DO NOTHING`);
    if (syncSections && secs.length) await tx.exec(sql`INSERT INTO "_ArticleToEditorialSection" ("A", "B") SELECT ${aId}, unnest(${sql.ints(secs.map((x) => x.id))}) ON CONFLICT DO NOTHING`);
    await tx.exec(sql`DELETE FROM "ArticleImage" WHERE "articleId" = ${aId}`);
    if (albumOrdered.length) await tx.exec(sql`INSERT INTO "ArticleImage" ("articleId", "mediaId", "position") SELECT ${aId}, m, p - 1 FROM unnest(${sql.ints(albumOrdered)}) WITH ORDINALITY AS t(m, p)`);
    if (syncProjects) {
      const have = await tx.rows<{ projectId: number }>(sql`SELECT "projectId" FROM "ArticleProject" WHERE "articleId" = ${aId}`), want = projs.map((x) => x.id);
      await tx.exec(sql`DELETE FROM "ArticleProject" WHERE "articleId" = ${aId} AND NOT ("projectId" = ANY(${sql.ints(want)}))`);
      for (const projectId of want.filter((p) => !have.some((h) => h.projectId === p))) {
        const last = await tx.count(sql`SELECT COALESCE(MAX("position"), 0) FROM "ArticleProject" WHERE "projectId" = ${projectId}`);
        await tx.exec(sql`INSERT INTO "ArticleProject" ("articleId", "projectId", "position") VALUES (${aId}, ${projectId}, ${last + 1})`);
      }
    }
    const trPublishedAt = trSt.status === "PUBLISHED" ? curTr?.publishedAt ?? now : curTr?.publishedAt ?? null;
    await tx.exec(sql`
      INSERT INTO "Translation" ("articleId", "lang", "slug", "title", "description", "blocks", "seoTitle", "seoDescription", "status", "publishedAt")
      VALUES (${aId}, ${lang}, ${slug}, ${d.title}, ${d.description}, ${sql.json(doc)}, ${d.seoTitle || null}, ${d.seoDescription || null}, ${trSt.status}, ${trPublishedAt})
      ON CONFLICT ("articleId", "lang") DO UPDATE SET "slug" = EXCLUDED."slug", "title" = EXCLUDED."title", "description" = EXCLUDED."description", "blocks" = EXCLUDED."blocks",
        "seoTitle" = EXCLUDED."seoTitle", "seoDescription" = EXCLUDED."seoDescription", "status" = EXCLUDED."status", "publishedAt" = EXCLUDED."publishedAt"`);
    if (goStatus === "PUBLISHED") await tx.exec(sql`UPDATE "TelegramSubmission" SET "status" = 'PUBLISHED' WHERE "articleId" = ${aId}`);
    await tx.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (${u.id}, ${`${existing ? "edited" : "created"} post${goStatus ? ` → ${goStatus}` : ""}`}, ${aId})`);
    return { id: aId };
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
  const saved = await db.maybe<{ title: string; status: string }>(sql`SELECT t."title", a."status"::text AS status FROM "Translation" t JOIN "Article" a ON a."id" = t."articleId" WHERE t."articleId" = ${article.id} AND t."lang" = ${lang}`);
  if (!saved || saved.title !== d.title || (goStatus && saved.status !== goStatus)) return fail(where(), "save_failed");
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
  const a = await db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`);
  if (!a) return fail("/admin/articles", "not_found");
  const titles = await db.rows<{ title: string }>(sql`SELECT "title" FROM "Translation" WHERE "articleId" = ${id}`);
  if (!STATUSES.includes(to)) return fail(where, "bad_transition");
  const chk = checkTransition(u, a, to); if (!chk.ok) return fail(where, chk.code);
  if (["PENDING", "APPROVED", "PUBLISHED", "SCHEDULED"].includes(to) && !titles.some((x) => x.title.trim())) return fail(where, "need_translation");
  const now = new Date(); let publishedAt = a.publishedAt;
  if (to === "PUBLISHED") publishedAt = a.publishedAt && a.publishedAt <= now ? a.publishedAt : now;
  if (to === "SCHEDULED") { publishedAt = fromLocalInput(String(f.get("publishAt") ?? "")); if (!publishedAt || publishedAt <= now) return fail(where, "future_date"); }
  const note = to === "REJECTED" ? String(f.get("note") ?? "").trim().slice(0, 1000) || null : null;
  try {
    await db.tx(async (tx) => {
      const reviewNote = to === "REJECTED" ? note : to === "PENDING" ? null : a.reviewNote, submittedAt = to === "PENDING" ? now : a.submittedAt;
      const untrend = to !== "PUBLISHED" && to !== "SCHEDULED";
      const changed = await tx.exec(sql`UPDATE "Article" SET "status" = ${to}, "publishedAt" = ${publishedAt}, "reviewNote" = ${reviewNote}, "submittedAt" = ${submittedAt}${untrend ? sql`, "trending" = FALSE, "trendingOrder" = NULL` : sql``}, "updatedAt" = ${now}
        WHERE "id" = ${id} AND "status" = ${a.status}`); // only if the status is still the one that was checked
      if (!changed) throw new Stale();
      // The article's ORIGINAL language version goes live (or into review) together with the article; other languages keep their own status.
      type Pick = { id: number; status: string; publishedAt: Date | null };
      const orig = (await tx.maybe<Pick>(sql`SELECT "id", "status", "publishedAt" FROM "Translation" WHERE "articleId" = ${id} AND "lang" = 'uz' LIMIT 1`)) ?? (await tx.maybe<Pick>(sql`SELECT "id", "status", "publishedAt" FROM "Translation" WHERE "articleId" = ${id} ORDER BY "id" LIMIT 1`));
      if (orig && (to === "PUBLISHED" || to === "SCHEDULED") && (orig.status === "DRAFT" || orig.status === "REVIEW")) await tx.exec(sql`UPDATE "Translation" SET "status" = 'PUBLISHED', "publishedAt" = ${orig.publishedAt ?? now} WHERE "id" = ${orig.id}`);
      if (orig && to === "PENDING" && orig.status === "DRAFT") await tx.exec(sql`UPDATE "Translation" SET "status" = 'REVIEW' WHERE "id" = ${orig.id}`);
      await tx.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (${u.id}, ${`status ${a.status} → ${to}${note ? ` (${note.slice(0, 80)})` : ""}`}, ${id})`);
      if (TG[to]) await tx.exec(sql`UPDATE "TelegramSubmission" SET "status" = ${TG[to]!} WHERE "articleId" = ${id}`);
    });
  } catch (e) { if (e instanceof Stale) return fail(where, "bad_transition"); throw e; }
  return { to: where, kind: "ok", code: to === "PUBLISHED" ? "post_published" : to === "DRAFT" && a.status === "PUBLISHED" ? "unpublished" : "status_changed", revalidate: ["/admin/articles", `/admin/articles/${id}`] };
}
