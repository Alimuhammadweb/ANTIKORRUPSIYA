import type { Metadata } from "next";
import { Mail } from "lucide-react";
import { notFound } from "next/navigation";
import { isLang, T } from "@/lib/i18n";
import { getSite } from "@/lib/settings";
import { PageHeader } from "@/components/listing";
import { SocialIcon } from "@/components/social-icons";
import { alternatesFor } from "@/lib/seo";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { lang } = await params; return isLang(lang) ? { title: `${T[lang].contact} — ANTIKORRUPSIYA`, alternates: alternatesFor(lang, "/contact") } : {}; }
/** Contact details come from Settings (e-mail and official social accounts). */
export default async function Contact({ params }: P) {
  const { lang } = await params; if (!isLang(lang)) notFound(); const t = T[lang], site = await getSite();
  const social = ([["Telegram", site.telegram], ["Facebook", site.facebook], ["X", site.x], ["YouTube", site.youtube], ["Instagram", site.instagram]] as [string, string][]).filter(([, u]) => u);
  return (
    <main><PageHeader kicker="ANTIKORRUPSIYA" title={t.contact} />
      <div className="wrap max-w-3xl space-y-8 py-10 md:py-14">
        {site.email && <a href={`mailto:${site.email}`} className="inline-flex items-center gap-3 font-serif text-xl hover:text-brand-ink"><Mail className="size-6 text-accent-ink" aria-hidden />{site.email}</a>}
        {social.length > 0 && <ul className="flex flex-wrap gap-3" aria-label={t.followUs}>{social.map(([n, u]) => <li key={n}><a href={u} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center gap-2 rounded-full border border-rule px-5 text-sm font-semibold transition-colors hover:border-accent"><SocialIcon name={n} className="size-4" />{n}</a></li>)}</ul>}
        {!site.email && social.length === 0 && <p className="text-mute">{t.noArticlesSection}</p>}
      </div></main>
  );
}
