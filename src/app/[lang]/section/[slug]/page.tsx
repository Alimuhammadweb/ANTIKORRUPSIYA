import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLang, T, LANGS, loc } from "@/lib/i18n";
import { HREFLANG } from "@/lib/locales";
import { listArticles, findSection, sectionWhere, slugOf } from "@/lib/queries";
import { dec } from "@/lib/slug";
import { Grid, PageHeader, Pager } from "@/components/listing";
import { hp } from "@/lib/locales";
import { abs } from "@/lib/seo";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string; slug: string }>; searchParams: Promise<{ page?: string }> };
/** Editorial section page (investigations, public appeals, fact-check, official relations, "Natija bor!"). */
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { lang, slug } = await params; if (!isLang(lang)) return {}; const s = await findSection(lang, dec(slug)); if (!s) return {};
  return { title: `${loc(s.names, lang)} — ANTIKORRUPSIYA`, description: loc(s.descriptions, lang) || undefined,
    alternates: { canonical: abs(lang, `/section/${slugOf(s, lang)}`), languages: Object.fromEntries(LANGS.map((l) => [HREFLANG[l], abs(l, `/section/${slugOf(s, l)}`)])) } };
}
export default async function Section({ params, searchParams }: P) {
  const { lang, slug } = await params; if (!isLang(lang)) notFound();
  const s = await findSection(lang, dec(slug)); if (!s) notFound();
  const page = Math.max(1, Number((await searchParams).page) || 1), r = await listArticles(lang, sectionWhere(s), { page });
  return (
    <main><PageHeader kicker="ANTIKORRUPSIYA" title={loc(s.names, lang)} sub={loc(s.descriptions, lang)} />
      <div className="wrap py-10 md:py-14"><Grid items={r.items} lang={lang} empty={T[lang].empty} /><Pager lang={lang} path={hp(lang, `/section/${slugOf(s, lang)}`)} params={{}} page={page} pages={r.pages} /></div></main>
  );
}
