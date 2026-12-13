// Relation loaders: the SQL equivalent of Prisma's `include`. Each one fetches the related rows of MANY parents in ONE query (`= ANY($1::int[])`),
// so a list of 12 articles costs a handful of queries, never one per article (no N+1). All values are bound parameters.
import { db, sql, type Sql } from "./db";
import type { ArticleImage, Category, EditorialSection, Media, SpecialProject, SpecialProjectTranslation, Tag, Translation } from "./types";

const uniq = (xs: (number | null | undefined)[]) => [...new Set(xs.filter((x): x is number => typeof x === "number"))];
export function groupBy<T, K>(rows: T[], key: (r: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>(); for (const r of rows) { const k = key(r); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); } return m;
}

export async function mediaByIds(ids: (number | null | undefined)[]): Promise<Map<number, Media>> {
  const u = uniq(ids); if (!u.length) return new Map();
  return new Map((await db.rows<Media>(sql`SELECT * FROM "Media" WHERE "id" = ANY(${sql.ints(u)})`)).map((m) => [m.id, m]));
}
export async function categoriesByIds(ids: (number | null | undefined)[]): Promise<Map<number, Category>> {
  const u = uniq(ids); if (!u.length) return new Map();
  return new Map((await db.rows<Category>(sql`SELECT * FROM "Category" WHERE "id" = ANY(${sql.ints(u)})`)).map((c) => [c.id, c]));
}
export async function authorNames(ids: (number | null | undefined)[]): Promise<Map<number, { name: string }>> {
  const u = uniq(ids); if (!u.length) return new Map();
  return new Map((await db.rows<{ id: number; name: string }>(sql`SELECT "id", "name" FROM "User" WHERE "id" = ANY(${sql.ints(u)})`)).map((x) => [x.id, { name: x.name }]));
}
/** Tags per article (join table "_ArticleToTag": A = article id, B = tag id), in tag id order. */
export async function tagsFor(articleIds: number[]): Promise<Map<number, Tag[]>> {
  if (!articleIds.length) return new Map();
  const rows = await db.rows<Tag & { articleId: number }>(sql`SELECT g.*, x."A" AS "articleId" FROM "_ArticleToTag" x JOIN "Tag" g ON g."id" = x."B" WHERE x."A" = ANY(${sql.ints(articleIds)}) ORDER BY g."id"`);
  return groupBy(rows, (r) => r.articleId);
}
/** Editorial sections per article (join table "_ArticleToEditorialSection": A = article id, B = section id). */
export async function sectionsFor(articleIds: number[]): Promise<Map<number, EditorialSection[]>> {
  if (!articleIds.length) return new Map();
  const rows = await db.rows<EditorialSection & { articleId: number }>(sql`SELECT s.*, x."A" AS "articleId" FROM "_ArticleToEditorialSection" x JOIN "EditorialSection" s ON s."id" = x."B" WHERE x."A" = ANY(${sql.ints(articleIds)}) ORDER BY s."id"`);
  return groupBy(rows, (r) => r.articleId);
}
/** Language versions per article, in id order. `published: true` keeps only versions whose own status is PUBLISHED. */
export async function translationsFor(articleIds: number[], o: { published?: boolean } = {}): Promise<Map<number, Translation[]>> {
  if (!articleIds.length) return new Map();
  const rows = await db.rows<Translation>(sql`SELECT * FROM "Translation" WHERE "articleId" = ANY(${sql.ints(articleIds)}) ${o.published ? sql`AND "status" = 'PUBLISHED'` : sql``} ORDER BY "id"`);
  return groupBy(rows, (r) => r.articleId);
}
/** Album (ordered photos) per article, each with its media row (two batch queries: the album rows, then their media). */
export async function imagesFor(articleIds: number[]): Promise<Map<number, (ArticleImage & { media: Media })[]>> {
  if (!articleIds.length) return new Map();
  const rows = await db.rows<ArticleImage>(sql`SELECT * FROM "ArticleImage" WHERE "articleId" = ANY(${sql.ints(articleIds)}) ORDER BY "position", "id"`);
  const media = await mediaByIds(rows.map((r) => r.mediaId));
  return groupBy(rows.flatMap((r) => (media.has(r.mediaId) ? [{ ...r, media: media.get(r.mediaId)! }] : [])), (r) => r.articleId);
}
/** Special projects per article with their language versions (the article page lists them). */
export async function projectsFor(articleIds: number[]): Promise<Map<number, { articleId: number; projectId: number; position: number; project: SpecialProject & { translations: SpecialProjectTranslation[] } }[]>> {
  if (!articleIds.length) return new Map();
  const links = await db.rows<{ articleId: number; projectId: number; position: number }>(sql`SELECT * FROM "ArticleProject" WHERE "articleId" = ANY(${sql.ints(articleIds)}) ORDER BY "position", "articleId"`);
  const pids = uniq(links.map((l) => l.projectId)); if (!pids.length) return new Map();
  const [ps, trs] = await Promise.all([
    db.rows<SpecialProject>(sql`SELECT * FROM "SpecialProject" WHERE "id" = ANY(${sql.ints(pids)})`),
    db.rows<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "projectId" = ANY(${sql.ints(pids)}) ORDER BY "id"`),
  ]);
  const byTr = groupBy(trs, (t) => t.projectId), byP = new Map(ps.map((p) => [p.id, p]));
  return groupBy(links.filter((l) => byP.has(l.projectId)).map((l) => ({ ...l, project: { ...byP.get(l.projectId)!, translations: byTr.get(l.projectId) ?? [] } })), (l) => l.articleId);
}

/** Language versions WITHOUT the (large) body, for admin lists: id, article, lang, slug, title, status. `take` limits the versions kept per article; `orderBy` is a trusted fragment. */
export type TrSlim = Pick<Translation, "id" | "articleId" | "lang" | "slug" | "title" | "status">;
export async function slimTranslations<T extends { id: number }>(rows: T[], o: { take?: number; orderBy?: Sql } = {}): Promise<(T & { translations: TrSlim[] })[]> {
  const ids = rows.map((r) => r.id);
  const trs = ids.length ? await db.rows<TrSlim>(sql`SELECT "id", "articleId", "lang", "slug", "title", "status" FROM "Translation" WHERE "articleId" = ANY(${sql.ints(ids)}) ORDER BY ${o.orderBy ?? sql`"id" ASC`}`) : [];
  const by = groupBy(trs, (t) => t.articleId);
  return rows.map((r) => ({ ...r, translations: (by.get(r.id) ?? []).slice(0, o.take ?? Infinity) }));
}
