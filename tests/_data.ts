// SQL test fixtures: create rows directly (as if earlier code had written them) and remove only what a test created. Parameterised, like the application.
import { sql } from "../src/lib/sql";
type Db = typeof import("../src/lib/db")["db"];
export type TrIn = { lang?: string; slug: string; title: string; description?: string; blocks?: unknown; status?: string };
export type Role = "JOURNALIST" | "EDITOR" | "ADMIN" | "SUPER_ADMIN";

export const fx = (db: Db) => ({
  user: (email: string, name: string, role: Role, canPublish = false) => db.one<{ id: number }>(sql`INSERT INTO "User" ("email", "name", "passwordHash", "role", "canPublish") VALUES (${email}, ${name}, 'x', ${role}, ${canPublish}) RETURNING "id"`),
  /** An article (and its language versions / album / tags) written directly. Returns the article row and its versions. */
  article: (o: { status?: string; authorId?: number | null; publishedAt?: Date | null; coverId?: number | null; categoryId?: number | null; format?: string; expiresAt?: Date | null; trending?: boolean; trendingOrder?: number | null; images?: { mediaId: number; position: number }[]; tr?: TrIn[] } = {}) =>
    db.tx(async (tx) => {
      const a = await tx.one<{ id: number; status: string; coverId: number | null }>(sql`INSERT INTO "Article" ("status", "authorId", "publishedAt", "coverId", "categoryId", "format", "expiresAt", "trending", "trendingOrder") VALUES (${o.status ?? "DRAFT"}, ${o.authorId ?? null}, ${o.publishedAt ?? null}, ${o.coverId ?? null}, ${o.categoryId ?? null}, ${o.format ?? "NEWS"}, ${o.expiresAt ?? null}, ${o.trending ?? false}, ${o.trendingOrder ?? null}) RETURNING *`);
      for (const i of o.images ?? []) await tx.exec(sql`INSERT INTO "ArticleImage" ("articleId", "mediaId", "position") VALUES (${a.id}, ${i.mediaId}, ${i.position})`);
      for (const t of o.tr ?? []) await tx.exec(sql`INSERT INTO "Translation" ("articleId", "lang", "slug", "title", "description", "blocks", "status") VALUES (${a.id}, ${t.lang ?? "uz"}, ${t.slug}, ${t.title}, ${t.description ?? ""}, ${sql.json(t.blocks ?? { type: "doc", content: [] })}, ${t.status ?? "PUBLISHED"})`);
      return { ...a, translations: await tx.rows<{ id: number; lang: string; title: string; slug: string; status: string; blocks: unknown; description: string }>(sql`SELECT * FROM "Translation" WHERE "articleId" = ${a.id} ORDER BY "id"`) };
    }),
  addTr: (articleId: number, t: TrIn) => db.exec(sql`INSERT INTO "Translation" ("articleId", "lang", "slug", "title", "description", "blocks", "status") VALUES (${articleId}, ${t.lang ?? "uz"}, ${t.slug}, ${t.title}, ${t.description ?? ""}, ${sql.json(t.blocks ?? {})}, ${t.status ?? "DRAFT"})`),
  trs: (articleId: number) => db.rows<{ id: number; articleId: number; lang: string; slug: string; title: string; description: string; blocks: unknown; status: string }>(sql`SELECT * FROM "Translation" WHERE "articleId" = ${articleId} ORDER BY "id"`),
  tr: (articleId: number, lang: string) => db.maybe<{ id: number; articleId: number; lang: string; slug: string; title: string; description: string; blocks: unknown; status: string }>(sql`SELECT * FROM "Translation" WHERE "articleId" = ${articleId} AND "lang" = ${lang}`),
  art: (id: number) => db.maybe<{ id: number; status: string; publishedAt: Date | null; updatedAt: Date; coverId: number | null; categoryId: number | null; authorId: number | null; trending: boolean }>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`),
  /** A media row in the pre-Cloudinary form: URL /api/media/<uuid>.<ext>, bytes in "MediaFile". */
  legacyMedia: (o: { filename: string; buf: Buffer; mime: string; kind: "IMAGE" | "VIDEO" | "DOCUMENT"; ext: string; sha256?: string | null }) => {
    const publicId = crypto.randomUUID();
    return db.tx(async (tx) => {
      const m = await tx.one<{ id: number; publicId: string; path: string; sha256: string | null; size: number }>(sql`INSERT INTO "Media" ("publicId", "path", "kind", "mime", "size", "sha256", "filename") VALUES (${publicId}, ${`/api/media/${publicId}.${o.ext}`}, ${o.kind}, ${o.mime}, ${o.buf.length}, ${o.sha256 ?? null}, ${o.filename}) RETURNING *`);
      await tx.exec(sql`INSERT INTO "MediaFile" ("mediaId", "data") VALUES (${m.id}, ${o.buf})`);
      return m;
    });
  },
  /** Delete the rows a test created. Targeted by ids / unique markers; never truncates anything. */
  cleanArticles: async (ids: number[], userIds: number[], marker: string) => {
    const found = await db.rows<{ id: number }>(sql`SELECT a."id" FROM "Article" a WHERE a."id" = ANY(${sql.ints(ids)}) OR a."authorId" = ANY(${sql.ints(userIds)}) OR EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND t."title" LIKE ${`%${marker}%`})`);
    const all = found.map((x) => x.id);
    await db.exec(sql`DELETE FROM "Activity" WHERE "articleId" = ANY(${sql.ints(all)}) OR "userId" = ANY(${sql.ints(userIds)})`);
    await db.exec(sql`DELETE FROM "Article" WHERE "id" = ANY(${sql.ints(all)})`);
    await db.exec(sql`DELETE FROM "PlatformSetting" WHERE "key" LIKE 'article-form:%' AND split_part("key", ':', 2) = ANY(${sql.texts(userIds.map(String))})`);
  },
});
