import { db, sql, type Sql } from "./db";
import { visible, notExpired } from "./visible";
import { categoriesByIds, groupBy, mediaByIds, tagsFor, translationsFor } from "./rel";
import type { L } from "./locales";
import type { Article, Category, EditorialSection, Media, SpecialProject, SpecialProjectTranslation, Tag, Translation } from "./types";

export const PAGE = 12;
/** A public article with what every card needs: cover, category, tags and its PUBLISHED language versions. */
export type Item = Article & { cover: Media | null; category: Category | null; tags: Tag[]; translations: Translation[] };

/** The one translation to show: the visitor's language if it exists, otherwise Uzbek, otherwise whatever the article has. */
export const pickTr = <T extends { lang: string }>(trs: T[], lang: L): T[] => { const best = trs.find((x) => x.lang === lang) ?? trs.find((x) => x.lang === "uz") ?? trs[0]; return best ? [best] : []; };
export const localize = <A extends { translations: { lang: string }[] }>(items: A[], lang: L): A[] => items.map((a) => ({ ...a, translations: pickTr(a.translations, lang) }));

// ---------------------------------------------------------------------------------------------------------------------------
// WHERE fragments over "Article" a. They replace the Prisma `where` objects that used to be passed around; combine them with sql.and().
// ---------------------------------------------------------------------------------------------------------------------------
export const ALL: Sql = sql`TRUE`;
export const F = {
  category: (id: number): Sql => sql`a."categoryId" = ${id}`,
  categoryKey: (key: string): Sql => sql`EXISTS (SELECT 1 FROM "Category" fc WHERE fc."id" = a."categoryId" AND fc."key" = ${key})`,
  tag: (id: number): Sql => sql`EXISTS (SELECT 1 FROM "_ArticleToTag" ft WHERE ft."A" = a."id" AND ft."B" = ${id})`,
  anyTag: (ids: number[]): Sql => sql`EXISTS (SELECT 1 FROM "_ArticleToTag" ft WHERE ft."A" = a."id" AND ft."B" = ANY(${sql.ints(ids)}))`,
  section: (id: number): Sql => sql`EXISTS (SELECT 1 FROM "_ArticleToEditorialSection" fs WHERE fs."A" = a."id" AND fs."B" = ${id})`,
  project: (id: number): Sql => sql`EXISTS (SELECT 1 FROM "ArticleProject" fp WHERE fp."articleId" = a."id" AND fp."projectId" = ${id})`,
  format: (f: string): Sql => sql`a."format" = ${f}`,
  formats: (fs: string[]): Sql => sql`a."format" = ANY(${fs}::"Format"[])`,
  ids: (ids: number[]): Sql => sql`a."id" = ANY(${sql.ints(ids)})`,
  notIds: (ids: number[]): Sql => sql`NOT (a."id" = ANY(${sql.ints(ids)}))`,
  notId: (id: number): Sql => sql`a."id" <> ${id}`,
  trending: sql`a."trending" = TRUE` as Sql,
  hasCover: sql`a."coverId" IS NOT NULL` as Sql,
};

/** Public (published, not expired) articles in any language. Announcements past their expiry date are hidden. */
export const base = (_lang: L, extra: Sql = ALL): Sql => sql.and([
  visible(),
  sql`EXISTS (SELECT 1 FROM "Translation" tp WHERE tp."articleId" = a."id" AND tp."status" = 'PUBLISHED')`,
  sql`(a."format" <> 'ANNOUNCEMENT' OR ${notExpired()})`,
  extra,
]);

type Sort = "new" | "views" | "trending";
const order = (s?: Sort): Sql =>
  s === "views" ? sql`a."views" DESC, a."publishedAt" DESC, a."id" DESC` : s === "trending" ? sql`a."trendingOrder" ASC NULLS LAST, a."publishedAt" DESC, a."id" DESC` : sql`a."publishedAt" DESC, a."id" DESC`;

/** Attach cover, category, tags and published translations to article rows (4 batch queries for the whole page). */
export async function toItems(rows: Article[]): Promise<Item[]> {
  const ids = rows.map((r) => r.id);
  const [covers, cats, tags, trs] = await Promise.all([mediaByIds(rows.map((r) => r.coverId)), categoriesByIds(rows.map((r) => r.categoryId)), tagsFor(ids), translationsFor(ids, { published: true })]);
  return rows.map((r) => ({ ...r, cover: r.coverId ? covers.get(r.coverId) ?? null : null, category: r.categoryId ? cats.get(r.categoryId) ?? null : null, tags: tags.get(r.id) ?? [], translations: trs.get(r.id) ?? [] }));
}
/** Public items matching `where` (already combined with base()), with an explicit ORDER BY / paging. */
export async function selectItems(where: Sql, o: { orderBy?: Sql; take?: number; skip?: number } = {}): Promise<Item[]> {
  const rows = await db.rows<Article>(sql`SELECT a.* FROM "Article" a WHERE ${where} ORDER BY ${o.orderBy ?? order("new")}${o.take ? sql` LIMIT ${o.take} OFFSET ${o.skip ?? 0}` : sql``}`);
  return toItems(rows);
}

export async function listArticles(lang: L, extra: Sql, o: { page: number; sort?: Sort; take?: number }) {
  const where = base(lang, extra), take = o.take ?? PAGE;
  const [items, total] = await Promise.all([
    selectItems(where, { orderBy: order(o.sort), take, skip: (o.page - 1) * take }),
    db.count(sql`SELECT count(*) FROM "Article" a WHERE ${where}`),
  ]);
  return { items: localize(items, lang), total, pages: Math.max(1, Math.ceil(total / take)) };
}
const inOrder = (ids: number[], rows: Item[]) => ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is Item => !!r);
/** Popular within a period, from the real daily view counters. days = 0 means all time (lifetime counter). */
export async function popular(lang: L, days: number, page: number, take = PAGE) {
  if (!days) return listArticles(lang, ALL, { page, sort: "views", take });
  const since = new Date(new Date().toISOString().slice(0, 10)); since.setUTCDate(since.getUTCDate() - (days - 1));
  const g = await db.rows<{ articleId: number }>(sql`SELECT v."articleId" FROM "ArticleView" v WHERE v."day" >= ${since}::date GROUP BY v."articleId" ORDER BY SUM(v."count") DESC, v."articleId" LIMIT 200`);
  const ids = g.map((x) => x.articleId);
  const rows = ids.length ? await selectItems(base(lang, F.ids(ids))) : [];
  const sorted = localize(inOrder(ids, rows), lang);
  return { items: sorted.slice((page - 1) * take, page * take), total: sorted.length, pages: Math.max(1, Math.ceil(sorted.length / take)) };
}
/** Items by id in the given order, only those still public in this language (deleted / unpublished picks disappear safely). */
export async function byIds(lang: L, ids: number[]): Promise<Item[]> {
  if (!ids.length) return [];
  return localize(inOrder(ids, await selectItems(base(lang, F.ids(ids)))), lang);
}
// ---- localized slugs for categories and tags ----
type Named = { key: string; slugs: unknown };
export const slugOf = (x: Named, lang: L) => { const s = (x.slugs as Record<string, string> | null)?.[lang]; return s || x.key; };
export const findCategory = (lang: L, slug: string) => db.maybe<Category>(sql`SELECT * FROM "Category" WHERE "active" AND ("slugs" ->> ${lang}::text = ${slug} OR "key" = ${slug}) ORDER BY "id" LIMIT 1`);
export const findTag = (lang: L, slug: string) => db.maybe<Tag>(sql`SELECT * FROM "Tag" WHERE ("slugs" ->> ${lang}::text = ${slug} OR "key" = ${slug}) ORDER BY "id" LIMIT 1`);
// ---- editorial sections and special projects ----
export const findSection = (lang: L, slug: string) => db.maybe<EditorialSection>(sql`SELECT * FROM "EditorialSection" WHERE "active" AND ("slugs" ->> ${lang}::text = ${slug} OR "key" = ${slug}) ORDER BY "id" LIMIT 1`);
/** Articles of an editorial section. `investigation` also collects every article whose format is INVESTIGATION (so existing investigations appear without re-filing them). */
export const sectionWhere = (s: { id: number; key: string }): Sql => (s.key === "investigation" ? sql.or([F.section(s.id), F.format("INVESTIGATION")]) : F.section(s.id));
export const PHOTO_VIDEO: Sql = F.formats(["PHOTO_NEWS", "GALLERY", "VIDEO"]);

/** A project is public when it is PUBLISHED and has at least one language version. Fragment over "SpecialProject" p. */
export const projectVisible = (now = new Date()): Sql => sql`(p."status" = 'PUBLISHED' AND p."publishedAt" <= ${now} AND EXISTS (SELECT 1 FROM "SpecialProjectTranslation" pt WHERE pt."projectId" = p."id"))`;
export type ProjectFull = SpecialProject & { cover: Media | null; translations: SpecialProjectTranslation[] };
/** Projects (with cover and all language versions) matching a WHERE over "SpecialProject" p. */
export async function loadProjects(where: Sql, orderBy: Sql = sql`p."id" DESC`, o: { take?: number; skip?: number } = {}): Promise<ProjectFull[]> {
  const rows = await db.rows<SpecialProject>(sql`SELECT p.* FROM "SpecialProject" p WHERE ${where} ORDER BY ${orderBy}${o.take ? sql` LIMIT ${o.take} OFFSET ${o.skip ?? 0}` : sql``}`);
  const ids = rows.map((r) => r.id);
  const [covers, trs] = await Promise.all([
    mediaByIds(rows.map((r) => r.coverId)),
    ids.length ? db.rows<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "projectId" = ANY(${sql.ints(ids)}) ORDER BY "id"`) : Promise.resolve([] as SpecialProjectTranslation[]),
  ]);
  const by = groupBy(trs, (t) => t.projectId);
  return rows.map((r) => ({ ...r, cover: r.coverId ? covers.get(r.coverId) ?? null : null, translations: by.get(r.id) ?? [] }));
}
/** One language version of a project: the visitor's language, else Uzbek, else any (same explicit fallback as for articles). */
export const pickProjectTr = <T extends { lang: string }>(trs: T[], lang: L): T | undefined => trs.find((x) => x.lang === lang) ?? trs.find((x) => x.lang === "uz") ?? trs[0];
export const findProject = async (lang: L, slug: string) => {
  // own language first; otherwise the same slug in another language (lang ASC = enum order, as before)
  const row = (await db.maybe<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "lang" = ${lang} AND "slug" = ${slug}`))
    ?? (await db.maybe<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "slug" = ${slug} ORDER BY "lang" ASC, "id" LIMIT 1`));
  if (!row) return null;
  const p = (await loadProjects(sql`p."id" = ${row.projectId}`))[0]; if (!p) return null;
  if (p.status !== "PUBLISHED" || !p.publishedAt || p.publishedAt > new Date()) return null;
  const mine = p.translations.find((x) => x.lang === lang);
  return { project: p, tr: mine ?? row, exact: !!mine };
};
/** The project's articles that are public in this language, in the editors' order. */
export async function projectArticles(lang: L, projectId: number, page: number, take = PAGE) {
  const links = await db.rows<{ articleId: number }>(sql`SELECT ap."articleId" FROM "ArticleProject" ap JOIN "Article" a ON a."id" = ap."articleId" WHERE ap."projectId" = ${projectId} AND ${base(lang)} ORDER BY ap."position" ASC, a."publishedAt" ASC, a."id" ASC`);
  const ids = links.map((l) => l.articleId), pageIds = ids.slice((page - 1) * take, page * take);
  const rows = pageIds.length ? await selectItems(F.ids(pageIds)) : [];
  return { items: localize(inOrder(pageIds, rows), lang), total: ids.length, pages: Math.max(1, Math.ceil(ids.length / take)) };
}
export { translationsFor };
