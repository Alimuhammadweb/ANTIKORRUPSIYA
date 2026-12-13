import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { db, sql } from "@/lib/db";
import type { Tag } from "@/lib/types";
import { loadBySlug } from "@/lib/article-load";
import { isLang, type L } from "@/lib/i18n";
import { isVisible } from "@/lib/visible";
import { base, F, localize, selectItems } from "@/lib/queries";
import { dec } from "@/lib/slug";
import { SITE_URL } from "@/lib/settings";
import { plainText } from "@/lib/blocks";
import { ArticleView, type FullArticle } from "@/components/article-view";
import { HREFLANG, OG_LOCALE } from "@/lib/locales";
import { ViewPing } from "@/components/article-extras";
import { hp } from "@/lib/locales";
import { abs } from "@/lib/seo";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string; slug: string }> };
const load = (lang: L, slug: string) => loadBySlug(lang, slug);

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { lang, slug } = await params; if (!isLang(lang)) return {};
  const tr = await load(lang, dec(slug)); if (!tr || tr.status !== "PUBLISHED" || !isVisible(tr.article)) return {};
  const title = tr.seoTitle || tr.title, description = tr.seoDescription || tr.description || plainText(tr.blocks).slice(0, 160), a = tr.article, img = a.cover ? (a.cover.path.startsWith("http") ? a.cover.path : `${SITE_URL}${a.cover.path}`) : undefined;
  const alts = a.translations.filter((x) => x.status === "PUBLISHED" && isVisible(x.article));
  return { title, description, robots: { index: true, follow: true },
    alternates: { canonical: abs(tr.lang, `/article/${tr.slug}`), languages: { ...Object.fromEntries(alts.map((x) => [HREFLANG[x.lang], abs(x.lang, `/article/${x.slug}`)])), ...(alts.find((x) => x.lang === "uz") ? { "x-default": abs("uz", `/article/${alts.find((x) => x.lang === "uz")!.slug}`) } : {}) } },
    openGraph: { type: "article", title, description, url: abs(tr.lang, `/article/${tr.slug}`), locale: OG_LOCALE[tr.lang], publishedTime: a.publishedAt?.toISOString(), modifiedTime: a.updatedAt.toISOString(), images: img ? [img] : [] },
    twitter: { card: img ? "summary_large_image" : "summary", title, description, images: img ? [img] : [] } };
}
export default async function ArticlePage({ params }: P) {
  const { lang, slug: raw } = await params; if (!isLang(lang)) notFound();
  const slug = dec(raw), tr = await load(lang, slug); if (!tr || tr.status !== "PUBLISHED" || !isVisible(tr.article)) notFound();
  if (tr.lang !== lang) { const mine = tr.article.translations.find((x) => x.lang === lang && x.status === "PUBLISHED" && isVisible(x.article)); if (mine) redirect(hp(lang, `/article/${mine.slug}`)); } // a real translation exists: use it
  const a = tr.article as unknown as FullArticle;
  const a2 = { ...a, translations: tr.article.translations.filter((x) => x.status === "PUBLISHED" && isVisible(x.article)) } as FullArticle;
  const rel = localize(await selectItems(base(lang, sql.and([F.notId(a.id), sql.or([a.categoryId ? F.category(a.categoryId) : null, a.tags.length ? F.anyTag(a.tags.map((x) => x.id)) : null])])), { orderBy: sql`a."publishedAt" DESC, a."id" DESC`, take: 3 }), lang);
  const popularTags = await db.rows<Tag>(sql`SELECT g.* FROM "Tag" g JOIN "_ArticleToTag" x ON x."B" = g."id" JOIN "Article" a ON a."id" = x."A" WHERE ${base(lang)} GROUP BY g."id" ORDER BY count(*) DESC, g."id" LIMIT 12`);
  const url = abs(lang, `/article/${tr.slug}`), img = a.cover ? (a.cover.path.startsWith("http") ? a.cover.path : `${SITE_URL}${a.cover.path}`) : undefined;
  const ld = { "@context": "https://schema.org", "@type": "NewsArticle", headline: tr.title.slice(0, 110), description: tr.description || undefined, inLanguage: HREFLANG[tr.lang], mainEntityOfPage: url, datePublished: a.publishedAt?.toISOString(), dateModified: a.updatedAt.toISOString(),
    image: img ? [img] : undefined, author: [{ "@type": "Organization", name: "ANTIKORRUPSIYA" }], publisher: { "@type": "Organization", name: "ANTIKORRUPSIYA", logo: { "@type": "ImageObject", url: `${SITE_URL}/brand/logo.png` } } };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <ViewPing id={a.id} />
      <ArticleView a={a2} tr={tr} lang={lang} shownLang={tr.lang} related={rel} url={url} popularTags={popularTags} />
    </>
  );
}
