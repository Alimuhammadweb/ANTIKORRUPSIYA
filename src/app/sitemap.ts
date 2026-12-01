import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { visible, notExpired } from "@/lib/visible";
import { LANGS, HREFLANG, type L } from "@/lib/locales";
import { abs } from "@/lib/seo";
import { slugOf, projectVisible } from "@/lib/queries";

export const dynamic = "force-dynamic";
const hl = (l: string) => HREFLANG[l as L];
// Only public, published articles (and active categories) are listed, with hreflang alternates between translations.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [rows, cats, secs, projs] = await Promise.all([
    db.translation.findMany({ where: { status: "PUBLISHED", article: { AND: [visible(), { OR: [{ format: { not: "ANNOUNCEMENT" } }, notExpired()] }] } }, select: { articleId: true, lang: true, slug: true, article: { select: { updatedAt: true } } } }),
    db.category.findMany({ where: { active: true } }),
    db.editorialSection.findMany({ where: { active: true } }),
    db.specialProject.findMany({ where: projectVisible(), include: { translations: true } }),
  ]);
  const byArticle = new Map<number, typeof rows>(); rows.forEach((r) => byArticle.set(r.articleId, [...(byArticle.get(r.articleId) ?? []), r]));
  const sections = ["", "/latest", "/popular", "/trending", "/photo-video", "/projects", "/about", "/contact", "/announcements", "/categories"];
  const fixed = LANGS.flatMap((l) => sections.map((p) => ({ url: abs(l, p), alternates: { languages: Object.fromEntries(LANGS.map((x) => [hl(x), abs(x, p)])) } })));
  const catUrls = LANGS.flatMap((l) => cats.map((c) => ({ url: abs(l, `/category/${slugOf(c, l)}`), alternates: { languages: Object.fromEntries(LANGS.map((x) => [hl(x), abs(x, `/category/${slugOf(c, x)}`)])) } })));
  const secUrls = LANGS.flatMap((l) => secs.map((c) => ({ url: abs(l, `/section/${slugOf(c, l)}`), alternates: { languages: Object.fromEntries(LANGS.map((x) => [hl(x), abs(x, `/section/${slugOf(c, x)}`)])) } })));
  const projUrls = projs.flatMap((p) => p.translations.map((tr) => ({ url: abs(tr.lang, `/project/${tr.slug}`), lastModified: p.updatedAt, alternates: { languages: Object.fromEntries(p.translations.map((x) => [hl(x.lang), abs(x.lang, `/project/${x.slug}`)])) } })));
  const arts = rows.map((r) => ({ url: abs(r.lang, `/article/${r.slug}`), lastModified: r.article.updatedAt, alternates: { languages: Object.fromEntries((byArticle.get(r.articleId) ?? []).map((x) => [hl(x.lang), abs(x.lang, `/article/${x.slug}`)])) } }));
  return [...fixed, ...catUrls, ...secUrls, ...projUrls, ...arts];
}
