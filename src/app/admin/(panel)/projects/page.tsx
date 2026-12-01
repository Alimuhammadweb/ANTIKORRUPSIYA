import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePerm } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { adminT } from "@/lib/admin-i18n";
import { LANGS } from "@/lib/locales";
import { fmtDateTime, type L } from "@/lib/i18n";
import { AdminPager, Flash, PageHead } from "@/components/admin/bits";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { deleteProject } from "./actions";

const PER = 20;
type SP = { q?: string; status?: string; page?: string; e?: string; ok?: string };
/** Special projects: named series of articles ("In the footsteps of ancient Khorezm"). */
export default async function Projects({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requirePerm("article.editAny"); const { t, lang } = await adminT(); const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1), q = (sp.q ?? "").trim().slice(0, 100), status = sp.status === "PUBLISHED" || sp.status === "DRAFT" ? sp.status : undefined;
  const where: Prisma.SpecialProjectWhereInput = { ...(status ? { status } : {}), ...(q ? { translations: { some: { OR: [{ title: { contains: q, mode: "insensitive" } }, { slug: { contains: q, mode: "insensitive" } }] } } } : {}) };
  const [rows, total] = await Promise.all([db.specialProject.findMany({ where, orderBy: { id: "desc" }, skip: (page - 1) * PER, take: PER, include: { translations: { select: { lang: true, title: true } }, _count: { select: { articles: true } } } }), db.specialProject.count({ where })]);
  const tab = (s: string) => `/admin/projects?${new URLSearchParams({ ...(q ? { q } : {}), ...(s ? { status: s } : {}) })}`;
  return (
    <div>
      <PageHead title={t("nav_projects")} sub={t("projects_sub")}><Link href="/admin/projects/new"><Button variant="primary">{t("new_project")}</Button></Link></PageHead><Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex gap-1 rounded-full border border-rule bg-surface p-1 shadow-sm" role="group">{["", "PUBLISHED", "DRAFT"].map((s) => <Link key={s} href={tab(s)} aria-current={(status ?? "") === s ? "page" : undefined} className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${(status ?? "") === s ? "bg-navy text-white dark:bg-accent dark:text-navy" : "text-mute hover:text-ink"}`}>{s ? t(`proj_${s}`) : t("tab_all")}</Link>)}</div>
        <form className="ml-auto flex gap-2">{status && <input type="hidden" name="status" value={status} />}<Input name="q" defaultValue={q} placeholder={t("search_title")} aria-label={t("search_title")} className="w-64" /><Button>{t("filter")}</Button></form>
      </div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>{t("title")}</th><th>{t("translations")}</th><th>{t("status")}</th><th className="text-right">{t("nav_articles")}</th><th>{t("updated")}</th><th /></tr></thead>
        <tbody>{rows.map((p) => { const tr = p.translations.find((x) => x.lang === (lang as L)) ?? p.translations.find((x) => x.lang === "uz") ?? p.translations[0]; return (
          <tr key={p.id}><td className="max-w-sm p-2"><Link href={`/admin/projects/${p.id}`} className="font-semibold hover:underline">{tr?.title ?? p.key}</Link></td>
            <td><span className="inline-flex flex-wrap gap-1">{LANGS.map((l) => { const on = p.translations.some((x) => x.lang === l); return <span key={l} title={on ? l.toUpperCase() : `${l.toUpperCase()}: ${t("trs_NONE")}`} className={`inline-flex h-[22px] min-w-[2.1rem] items-center justify-center rounded-md px-1.5 text-[10.5px] font-bold ${on ? "bg-emerald-500/25 text-emerald-800 dark:text-emerald-300" : "border border-dashed border-mute/50 text-mute/70"}`}>{l.toUpperCase()}</span>; })}</span></td>
            <td><Badge tone={p.status === "PUBLISHED" ? "green" : "gray"}>{t(`proj_${p.status}`)}</Badge></td><td className="text-right tabular-nums">{p._count.articles}</td><td className="text-xs text-mute">{fmtDateTime(p.updatedAt, lang as L)}</td>
            <td><div className="flex justify-end gap-1.5"><Link href={`/admin/projects/${p.id}`} className="inline-flex h-8 items-center rounded-lg border border-rule bg-surface px-3 text-xs font-semibold shadow-sm hover:bg-band">{t("edit")}</Link>
              {can(u, "article.delete") && <form action={deleteProject}><input type="hidden" name="id" value={p.id} /><ConfirmButton size="sm" variant="danger" title={t("confirm_title_delete")} message={t("confirm_delete_project", { n: p._count.articles })}>{t("delete")}</ConfirmButton></form>}</div></td></tr>); })}
          {!rows.length && <tr><td colSpan={6} className="p-8 text-center text-mute">{t("no_projects")}</td></tr>}</tbody></table></div>
      <AdminPager base="/admin/projects" params={{ q, status }} page={page} pages={Math.max(1, Math.ceil(total / PER))} prev={t("prev")} next={t("next")} />
    </div>
  );
}
