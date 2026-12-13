import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, X } from "lucide-react";
import { db, sql } from "@/lib/db";
import { slimTranslations } from "@/lib/rel";
import { loadProjects } from "@/lib/queries";
import type { Article, ArticleProject } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { adminT } from "@/lib/admin-i18n";
import { LANGS, LABEL } from "@/lib/locales";
import { Flash } from "@/components/admin/bits";
import { CoverField } from "@/components/admin/fields";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { SubmitButton } from "@/components/admin/submit-button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { saveProject, deleteProject, attachArticle, detachArticle, moveArticle } from "../actions";

type SP = { e?: string; ok?: string; q?: string };
const title = (trs: { lang: string; title: string }[]) => (trs.find((x) => x.lang === "uz") ?? trs[0])?.title;
export default async function EditProject({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const u = await requirePerm("article.editAny"); const { t } = await adminT(); const { id } = await params, sp = await searchParams;
  const p = id === "new" ? null : await (async () => {
    const base = (await loadProjects(sql`p."id" = ${Number(id) || 0}`))[0]; if (!base) return null;
    const links = await db.rows<ArticleProject>(sql`SELECT * FROM "ArticleProject" WHERE "projectId" = ${base.id} ORDER BY "position" ASC, "articleId" ASC`);
    const arts = await slimTranslations(links.length ? await db.rows<Article>(sql`SELECT * FROM "Article" WHERE "id" = ANY(${sql.ints(links.map((l) => l.articleId))})`) : []);
    return { ...base, articles: links.flatMap((l) => { const a = arts.find((x) => x.id === l.articleId); return a ? [{ ...l, article: a }] : []; }) };
  })();
  if (id !== "new" && !p) notFound();
  const q = (sp.q ?? "").trim().slice(0, 100), have = new Set(p?.articles.map((x) => x.articleId));
  const found = p && q ? (await slimTranslations(await db.rows<Article>(sql`SELECT a.* FROM "Article" a WHERE EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND t."title" ILIKE ${sql.contains(q)}) ORDER BY a."id" DESC LIMIT 20`))).filter((a) => !have.has(a.id)).slice(0, 8) : [];
  const m = p?.cover, dto = m && { id: m.id, path: m.path, kind: m.kind, mime: m.mime, size: m.size, filename: m.filename, alt: m.alt, caption: m.caption, credit: m.credit };
  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3"><Link href="/admin/projects" className="inline-flex items-center gap-1.5 text-sm font-semibold text-mute hover:text-ink"><ArrowLeft className="size-4" aria-hidden />{t("nav_projects")}</Link>
        <h1 className="text-xl font-extrabold tracking-tight">{p ? t("edit_project") : t("new_project")}</h1></div>
      <Flash sp={sp} />
      <form action={saveProject} className="grid gap-5 lg:grid-cols-[1fr_18rem]"><input type="hidden" name="id" value={p?.id ?? 0} />
        <div className="space-y-3">
          {LANGS.map((l) => { const v = p?.translations.find((x) => x.lang === l), filled = !!v, body = (
            <div className="space-y-3">
              <Field label={t("title")}><Input name={`ptitle_${l}`} required={l === "uz"} maxLength={200} defaultValue={v?.title ?? ""} /></Field>
              <Field label={t("slug")} hint={t("slug_hint")}><Input name={`pslug_${l}`} maxLength={100} defaultValue={v?.slug ?? ""} /></Field>
              <Field label={t("description")}><Textarea name={`pdesc_${l}`} rows={3} maxLength={2000} defaultValue={v?.description ?? ""} /></Field>
              <Field label={t("seo_title")}><Input name={`pseo_${l}`} maxLength={200} defaultValue={v?.seoTitle ?? ""} /></Field>
              <Field label={t("seo_description")}><Input name={`pseod_${l}`} maxLength={400} defaultValue={v?.seoDescription ?? ""} /></Field>
            </div>); return l === "uz" ? <Card key={l}><CardHeader>{LABEL[l]} · {t("required")}</CardHeader><CardBody>{body}</CardBody></Card>
            : <details key={l} open={filled} className="rounded-xl border border-rule bg-surface shadow-[var(--shadow-card)]"><summary className="cursor-pointer select-none px-5 py-3 text-sm font-bold">{LABEL[l]}{filled ? " ✓" : ` — ${t("trs_NONE")}`}</summary><div className="border-t border-rule p-5">{body}</div></details>; })}
          <p className="text-xs text-mute">{t("project_versions_hint")}</p>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Card><CardBody className="space-y-3"><SubmitButton variant="primary" className="h-11 w-full">{t("save")}</SubmitButton>
            <Field label={t("status")}><Select name="status" defaultValue={p?.status ?? "DRAFT"}><option value="DRAFT">{t("proj_DRAFT")}</option><option value="PUBLISHED">{t("proj_PUBLISHED")}</option></Select></Field></CardBody></Card>
          <Card><CardHeader>{t("cover")}</CardHeader><CardBody><CoverField initial={dto ?? null} /></CardBody></Card>
        </aside></form>
      {p && (
        <Card><CardHeader>{t("project_articles")} ({p.articles.length})</CardHeader><CardBody className="space-y-4">
          {p.articles.length === 0 ? <p className="text-sm text-mute">{t("no_articles")}</p> : (
            <ol className="divide-y divide-rule rounded-xl border border-rule">{p.articles.map((x, i) => (
              <li key={x.articleId} className="flex items-center gap-2 p-2.5 text-sm"><span className="w-6 text-center text-xs text-mute">{i + 1}</span>
                <Link href={`/admin/articles/${x.articleId}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">{title(x.article.translations) ?? `#${x.articleId}`}</Link>
                <form action={moveArticle}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="articleId" value={x.articleId} /><input type="hidden" name="dir" value="up" /><button aria-label={t("move_up")} disabled={i === 0} className="grid size-8 place-items-center rounded-lg border border-rule hover:bg-band disabled:opacity-40"><ArrowUp className="size-4" aria-hidden /></button></form>
                <form action={moveArticle}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="articleId" value={x.articleId} /><input type="hidden" name="dir" value="down" /><button aria-label={t("move_down")} disabled={i === p.articles.length - 1} className="grid size-8 place-items-center rounded-lg border border-rule hover:bg-band disabled:opacity-40"><ArrowDown className="size-4" aria-hidden /></button></form>
                <form action={detachArticle}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="articleId" value={x.articleId} /><button aria-label={t("remove")} title={t("detach_article")} className="grid size-8 place-items-center rounded-lg border border-rule hover:bg-band"><X className="size-4" aria-hidden /></button></form></li>))}</ol>)}
          <form className="flex gap-2"><Input name="q" defaultValue={q} placeholder={t("search_title")} aria-label={t("search_title")} className="max-w-sm" /><SubmitButton variant="outline">{t("find_article")}</SubmitButton></form>
          {q && (found.length === 0 ? <p className="text-sm text-mute">{t("no_results")}</p> : (
            <ul className="divide-y divide-rule rounded-xl border border-rule">{found.map((a) => <li key={a.id} className="flex items-center gap-2 p-2.5 text-sm"><span className="min-w-0 flex-1 truncate">{title(a.translations) ?? `#${a.id}`}</span>
              <form action={attachArticle}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="articleId" value={a.id} /><SubmitButton size="sm" variant="primary">{t("attach_article")}</SubmitButton></form></li>)}</ul>))}
        </CardBody></Card>)}
      {p && can(u, "article.delete") && <Card className="max-w-sm"><CardHeader>{t("danger_zone")}</CardHeader><CardBody><form action={deleteProject}><input type="hidden" name="id" value={p.id} /><ConfirmButton variant="danger" className="w-full" title={t("confirm_title_delete")} message={t("confirm_delete_project", { n: p.articles.length })}>{t("delete")}</ConfirmButton></form></CardBody></Card>}
    </div>
  );
}
