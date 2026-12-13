import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLang, T } from "@/lib/i18n";
import { getSite } from "@/lib/settings";
import { PageHeader } from "@/components/listing";
import { alternatesFor } from "@/lib/seo";
import { hp } from "@/lib/locales";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { lang } = await params; return isLang(lang) ? { title: `${T[lang].aboutUs} — ANTIKORRUPSIYA`, description: T[lang].tagline, alternates: alternatesFor(lang, "/about") } : {}; }
/** About the editorial office. The text is the one the administrators enter under Settings → footer text (per language); until they do, the site tagline is shown. No invented facts. */
export default async function About({ params }: P) {
  const { lang } = await params; if (!isLang(lang)) notFound(); const t = T[lang], site = await getSite();
  return (
    <main><PageHeader kicker="ANTIKORRUPSIYA" title={t.aboutUs} sub={t.tagline} />
      <div className="wrap max-w-3xl py-10 md:py-14"><p className="font-serif text-xl leading-relaxed">{site.footer[lang] || t.tagline}</p>
        <Link href={hp(lang, `/contact`)} className="mt-8 inline-flex h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-navy transition-colors hover:bg-accent-strong">{t.contact}</Link></div></main>
  );
}
