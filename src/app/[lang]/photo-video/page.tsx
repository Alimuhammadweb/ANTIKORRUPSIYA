import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLang, T } from "@/lib/i18n";
import { listArticles, PHOTO_VIDEO } from "@/lib/queries";
import { Grid, PageHeader, Pager } from "@/components/listing";
import { alternatesFor } from "@/lib/seo";
import { hp } from "@/lib/locales";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string }>; searchParams: Promise<{ page?: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { lang } = await params; return isLang(lang) ? { title: `${T[lang].photoVideo} — ANTIKORRUPSIYA`, alternates: alternatesFor(lang, "/photo-video") } : {}; }
/** Photo and video: photo news, galleries and video stories. */
export default async function PhotoVideo({ params, searchParams }: P) {
  const { lang } = await params; if (!isLang(lang)) notFound();
  const page = Math.max(1, Number((await searchParams).page) || 1), r = await listArticles(lang, PHOTO_VIDEO, { page });
  return (
    <main><PageHeader kicker="ANTIKORRUPSIYA" title={T[lang].photoVideo} />
      <div className="wrap py-10 md:py-14"><Grid items={r.items} lang={lang} empty={T[lang].empty} /><Pager lang={lang} path={hp(lang, `/photo-video`)} params={{}} page={page} pages={r.pages} /></div></main>
  );
}
