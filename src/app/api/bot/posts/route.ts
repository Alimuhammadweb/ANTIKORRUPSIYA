// Contract for the Telegram bot (multipart/form-data). One language (Uzbek Cyrillic), one request, one published post.
// Headers: Authorization: Bearer $BOT_API_SECRET · X-Telegram-User-Id (must be listed in TELEGRAM_ADMIN_IDS on the server) · Idempotency-Key?
// Fields:  title (required) · text (required) · category? (key of an ACTIVE category, see GET /api/bot/categories; unknown -> 422 "unknown_category")
//          tags? (comma-separated tag keys) · media_group_id? · cover_index? (default 0) · images: 0..n files (JPEG/PNG/WebP)
// The post is saved as PUBLISHED with publishedAt = now and is publicly visible at once: there is no approval step.
// Sending the same post twice never creates a second record (idempotency key, album id, or content fingerprint).
// Success: { ok: true, articleId, status: "PUBLISHED", published: true, title, url, path, images, duplicate? }  (201 new, 200 with duplicate: true for a repeat)
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "crypto";
import { db, sql, isUnique } from "@/lib/db";
import type { Media } from "@/lib/types";
import { storeFileDetailed, removeCreatedMedia } from "@/lib/media";
import { botGate, telegramAdmin } from "@/lib/bot-auth";
import { cleanDoc } from "@/lib/blocks";
import { slugify } from "@/lib/slug";
import { SITE_URL } from "@/lib/settings";

const MAX_IMAGES = 10;
// The default language (Uzbek Cyrillic) has no URL prefix; the old /uz/... form still works (it redirects).
const view = (slug: string) => ({ path: `/article/${slug}`, url: `${SITE_URL}/article/${slug}` });
/** Response for a submission that already exists: the same article with its real current status and link. */
async function duplicateOf(key: string) {
  const dup = await db.maybe<{ articleId: number; status: string }>(sql`SELECT s."articleId", a."status"::text AS status FROM "TelegramSubmission" s JOIN "Article" a ON a."id" = s."articleId" WHERE s."idempotencyKey" = ${key}`);
  if (!dup) return null;
  const tr = await db.maybe<{ title: string; slug: string }>(sql`SELECT "title", "slug" FROM "Translation" WHERE "articleId" = ${dup.articleId} AND "lang" = 'uz' LIMIT 1`);
  return NextResponse.json({ ok: true, articleId: dup.articleId, duplicate: true, status: dup.status, published: dup.status === "PUBLISHED", title: tr?.title ?? "", ...(tr ? view(tr.slug) : {}) });
}
export async function POST(req: NextRequest) {
  const denied = await botGate(req); if (denied) return denied;
  const admin = telegramAdmin(req); if (admin instanceof NextResponse) return admin;

  const f = await req.formData().catch(() => null); if (!f) return NextResponse.json({ error: "multipart body required" }, { status: 400 });
  const text = String(f.get("text") ?? "").trim().slice(0, 20000), title = String(f.get("title") ?? "").trim().slice(0, 200);
  if (!title) return NextResponse.json({ error: "title required" }, { status: 400 });
  if (!text) return NextResponse.json({ error: "text required" }, { status: 400 });
  const group = f.get("media_group_id") ? String(f.get("media_group_id")).slice(0, 100) : null;
  const files = f.getAll("images").filter((x): x is File => typeof x !== "string" && x.size > 0).slice(0, MAX_IMAGES);
  let key: string | null = (req.headers.get("idempotency-key") || (group ? `mg:${group}` : "")).slice(0, 200) || null;
  if (!key) { // no key from the bot: fingerprint the content so an accidental resend is still recognised
    const h = createHash("sha256").update(`${title}\n${text}`); for (const file of files) h.update(Buffer.from(await file.arrayBuffer()));
    key = `h:${h.digest("hex")}`;
  }
  const dup = await duplicateOf(key); if (dup) return dup;

  // Validate the category BEFORE any file is stored: a typo must never silently create an uncategorised article.
  const catKey = String(f.get("category") ?? "").trim();
  const cat = catKey ? await db.maybe<{ id: number }>(sql`SELECT "id" FROM "Category" WHERE "key" = ${catKey} AND "active" LIMIT 1`) : null;
  if (catKey && !cat) return NextResponse.json({ error: "unknown_category", message: `category "${catKey.slice(0, 80)}" does not exist or is not active` }, { status: 422 });

  const stored: Media[] = [];
  const created: number[] = []; // ids of the rows THIS request created; files that already existed (reused) are never in here, so a failure can never delete them
  try {
    for (const file of files) { const { media: m, reused } = await storeFileDetailed(file); if (!reused) created.push(m.id); if (m.kind !== "IMAGE") throw new Error(`not an image: ${file.name}`); stored.push(m); }
    const tags = await db.rows<{ id: number }>(sql`SELECT "id" FROM "Tag" WHERE "key" = ANY(${sql.texts(String(f.get("tags") ?? "").split(",").map((s) => s.trim()).filter(Boolean))})`);
    const cover = stored[Math.min(Math.max(Number(f.get("cover_index")) || 0, 0), Math.max(stored.length - 1, 0))];
    const blocks = cleanDoc({ type: "doc", content: text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => ({ type: "paragraph", content: p.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]) })) });
    const slug = `${slugify(title) || "post"}-${randomUUID().slice(0, 6)}`;
    const now = new Date(), format = stored.length > 1 ? "PHOTO_NEWS" : "NEWS";
    // ONE transaction: the article, its language version, album, tags, Telegram marker and log entry all exist, or none of them does.
    const article = await db.tx(async (tx) => {
      const a = await tx.one<{ id: number; status: string }>(sql`INSERT INTO "Article" ("format", "status", "publishedAt", "categoryId", "coverId", "updatedAt") VALUES (${format}, 'PUBLISHED', ${now}, ${cat?.id ?? null}, ${cover?.id ?? null}, ${now}) RETURNING "id", "status"::text AS status`);
      if (tags.length) await tx.exec(sql`INSERT INTO "_ArticleToTag" ("A", "B") SELECT ${a.id}, unnest(${sql.ints(tags.map((t) => t.id))}) ON CONFLICT DO NOTHING`);
      if (stored.length) await tx.exec(sql`INSERT INTO "ArticleImage" ("articleId", "mediaId", "position") SELECT ${a.id}, m, p - 1 FROM unnest(${sql.ints(stored.map((m) => m.id))}) WITH ORDINALITY AS t(m, p)`);
      await tx.exec(sql`INSERT INTO "Translation" ("articleId", "lang", "slug", "title", "description", "blocks") VALUES (${a.id}, 'uz', ${slug}, ${title}, ${text.replace(/\s+/g, " ").slice(0, 200)}, ${sql.json(blocks)})`);
      await tx.exec(sql`INSERT INTO "TelegramSubmission" ("idempotencyKey", "articleId", "originalText", "mediaGroupId", "telegramUserId", "status") VALUES (${key}, ${a.id}, ${text}, ${group}, ${admin.id}, 'PUBLISHED')`);
      await tx.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (NULL, ${`Telegram post published by ${admin.id} (${stored.length} image(s))`}, ${a.id})`);
      return a;
    });
    return NextResponse.json({ ok: true, articleId: article.id, images: stored.length, status: article.status, published: true, title, ...view(slug) }, { status: 201 });
  } catch (e) {
    // roll back ONLY the files this request created, and only if nothing references them (checked again under a row lock); files that already existed are never touched
    await removeCreatedMedia(created).catch((err) => console.error("bot post: media cleanup failed", err));
    if (isUnique(e)) { // concurrent retry of the same submission: the winner already created it
      const dup2 = await duplicateOf(key); if (dup2) return dup2;
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 422 }); // never reported as processed
  }
}
