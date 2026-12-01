import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLang, T, LANGS, LABEL } from "@/lib/i18n";
import { HREFLANG } from "@/lib/locales";
import { findProject, projectArticles } from "@/lib/queries";
import { dec } from "@/lib/slug";
import { Grid, PageHeader, Pager } from "@/components/listing";
import { SITE_URL } from "@/lib/settings";
import { hp } from "@/lib/locales";
import { abs } from "@/lib/seo";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string; slug: string }>; searchParams: Promise<{ page?: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { lang, slug } = await params; if (!isLang(lang)) return {}; const f = await findProject(lang, dec(slug)); if (!f) return {};
  const live = f.project.translations, cover = f.project.cover ? `${SITE_URL}${f.project.cover.path}` : undefined;
  return { title: `${f.tr.seoTitle || f.tr.title} — ANTIKORRUPSIYA`, description: f.tr.seoDescription || f.tr.description || undefined,
    alternates: { canonical: abs(f.tr.lang, `/project/${f.tr.slug}`), languages: Object.fromEntries(LANGS.flatMap((l) => { const x = live.find((y) => y.lang === l); return x ? [[HREFLANG[l], abs(l, `/project/${x.slug}`)]] : []; })) },
    openGraph: { type: "website", title: f.tr.title, description: f.tr.description || undefined, images: cover ? [cover] : [] } };
}
/** One special project: cover, description and its articles (only those public in this language), plus links to the project's other language versions. */
export default async function Project({ params, searchParams }: P) {
  const { lang, slug } = await params; if (!isLang(lang)) notFound(); const t = T[lang];
  const f = await findProject(lang, dec(slug)); if (!f) notFound();
  const page = Math.max(1, Number((await searchParams).page) || 1), r = await projectArticles(lang, f.project.id, page), others = f.project.translations.filter((x) => x.lang !== lang);
  return (
    <main>
      <PageHeader kicker={t.specialProjects} title={f.tr.title} sub={f.tr.description}>
        {!f.exact && <p className="mb-3 inline-flex rounded-full bg-accent/15 px-3 py-1 text-sm font-semibold text-accent-ink">{t.languageNoteProject} ({LABEL[f.tr.lang]})</p>}
        {others.length > 0 && <p className="flex flex-wrap gap-1.5 text-xs" aria-label={t.language}>{others.map((o) => <Link key={o.lang} href={hp(o.lang, `/project/${o.slug}`)} hrefLang={HREFLANG[o.lang]} className="rounded-full border border-rule bg-surface px-3 py-1 font-semibold transition-colors hover:border-accent hover:text-accent-ink">{LABEL[o.lang]}</Link>)}</p>}
      </PageHeader>
      <div className="wrap py-10 md:py-14">
        {f.project.cover && <figure className="mb-10"><img src={f.project.cover.path} alt={f.project.cover.alt ?? f.tr.title} className="w-full max-w-5xl rounded-xl shadow-[var(--shadow-card)]" /></figure>}
        <Grid items={r.items} lang={lang} empty={t.empty} bigFirst={false} /><Pager lang={lang} path={hp(lang, `/project/${f.tr.slug}`)} params={{}} page={page} pages={r.pages} />
      </div>
    </main>
  );
}
