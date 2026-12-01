import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, FolderOpen } from "lucide-react";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { isLang, T } from "@/lib/i18n";
import { base, pickProjectTr, projectVisible } from "@/lib/queries";
import { PageHeader } from "@/components/listing";
import { alternatesFor } from "@/lib/seo";
import { hp } from "@/lib/locales";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ lang: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { lang } = await params; return isLang(lang) ? { title: `${T[lang].specialProjects} — ANTIKORRUPSIYA`, alternates: alternatesFor(lang, "/projects") } : {}; }
/** Special projects: series of related articles. A project is listed in a language it has no version for under its Uzbek (or first) version, never silently as another project. */
export default async function Projects({ params }: P) {
  const { lang } = await params; if (!isLang(lang)) notFound(); const t = T[lang];
  const projects = await db.specialProject.findMany({ where: projectVisible(), orderBy: [{ publishedAt: "desc" }, { id: "desc" }], include: { cover: true, translations: true } });
  const counts = await Promise.all(projects.map((p) => db.articleProject.count({ where: { projectId: p.id, article: base(lang) } })));
  return (
    <main><PageHeader kicker="ANTIKORRUPSIYA" title={t.specialProjects} />
      {projects.length === 0 ? <div className="wrap py-14"><div className="grid place-items-center rounded-2xl border border-dashed border-rule bg-band/50 px-6 py-20 text-center"><FolderOpen className="mb-3 size-8 text-mute/60" strokeWidth={1.5} aria-hidden /><p className="max-w-sm text-mute">{t.noProjects}</p></div></div>
        : <ul className="wrap grid gap-5 py-10 sm:grid-cols-2 md:py-14 lg:grid-cols-3">{projects.map((p, i) => { const tr = pickProjectTr(p.translations, lang)!; return (
          <li key={p.id}><Link href={hp(lang, `/project/${tr.slug}`)} className="group card-pub relative flex h-full flex-col overflow-hidden">
            <div className="relative aspect-[16/9] overflow-hidden bg-band" aria-hidden>{p.cover ? <img src={p.cover.path} alt="" loading="lazy" className="size-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" /> : <div className="art absolute inset-0" />}</div>
            <div className="flex flex-1 flex-col p-5"><h2 className="headline text-[1.4rem]">{tr.title}</h2>{tr.description && <p className="mt-2 line-clamp-3 flex-1 font-serif text-[0.98rem] leading-relaxed text-mute">{tr.description}</p>}
              <p className="mt-5 flex items-center justify-between border-t border-rule pt-3 text-sm font-semibold"><span className="text-mute">{counts[i]} {t.articlesCount}</span><ArrowUpRight className="size-5 text-accent-ink" aria-hidden /></p></div>
          </Link></li>); })}</ul>}
    </main>
  );
}
