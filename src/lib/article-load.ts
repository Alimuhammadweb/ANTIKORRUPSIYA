// Loads ONE article with everything the article page, the preview and the editor need (the SQL replacement of the deep Prisma `include`).
import { db, sql } from "./db";
import { authorNames, categoriesByIds, imagesFor, mediaByIds, projectsFor, sectionsFor, tagsFor, translationsFor } from "./rel";
import type { Article, ArticleImage, Category, EditorialSection, Lang, Media, SpecialProject, SpecialProjectTranslation, Tag, Translation } from "./types";

export type FullArticle = Article & {
  cover: Media | null; category: Category | null; tags: Tag[]; sections: EditorialSection[];
  projects: { articleId: number; projectId: number; position: number; project: SpecialProject & { translations: SpecialProjectTranslation[] } }[];
  author: { name: string } | null; images: (ArticleImage & { media: Media })[];
  /** every language version; each carries the status / publication time of its article (a version is public only when BOTH are public). */
  translations: (Translation & { article: { status: Article["status"]; publishedAt: Date | null } })[];
};

export async function loadFullArticle(id: number): Promise<FullArticle | null> {
  const a = await db.maybe<Article>(sql`SELECT * FROM "Article" WHERE "id" = ${id}`); if (!a) return null;
  const [cover, cats, tags, sections, projects, authors, images, trs] = await Promise.all([
    mediaByIds([a.coverId]), categoriesByIds([a.categoryId]), tagsFor([id]), sectionsFor([id]), projectsFor([id]), authorNames([a.authorId]), imagesFor([id]), translationsFor([id]),
  ]);
  return {
    ...a, cover: a.coverId ? cover.get(a.coverId) ?? null : null, category: a.categoryId ? cats.get(a.categoryId) ?? null : null,
    tags: tags.get(id) ?? [], sections: sections.get(id) ?? [], projects: projects.get(id) ?? [], author: a.authorId ? authors.get(a.authorId) ?? null : null,
    images: images.get(id) ?? [], translations: (trs.get(id) ?? []).map((t) => ({ ...t, article: { status: a.status, publishedAt: a.publishedAt } })),
  };
}

/** The translation with this slug in the visitor's language; otherwise the same slug in the article's original language (articles are written once, normally in Uzbek). */
export async function loadBySlug(lang: Lang, slug: string) {
  const row = (await db.maybe<Translation>(sql`SELECT * FROM "Translation" WHERE "lang" = ${lang} AND "slug" = ${slug}`))
    ?? (await db.maybe<Translation>(sql`SELECT * FROM "Translation" WHERE "slug" = ${slug} ORDER BY "lang" ASC, "id" LIMIT 1`));
  if (!row) return null;
  const article = await loadFullArticle(row.articleId); if (!article) return null;
  return { ...row, article };
}
