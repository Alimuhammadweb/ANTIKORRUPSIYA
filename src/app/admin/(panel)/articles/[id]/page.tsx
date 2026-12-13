import Link from "next/link";
import { randomUUID } from "crypto";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { db, sql } from "@/lib/db";
import { loadFullArticle } from "@/lib/article-load";
import { groupBy } from "@/lib/rel";
import { loadProjects } from "@/lib/queries";
import type { Activity, Article, Lang, Category, EditorialSection, Tag } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { adminT } from "@/lib/admin-i18n";
import { allowedNext, canEditArticle, canViewArticle, type Status } from "@/lib/workflow";
import { toDoc } from "@/lib/blocks";
import { toLocalInput } from "@/lib/time";
import { fmtDateTime, loc, type L } from "@/lib/i18n";
import { LANGS, LABEL, isLang } from "@/lib/locales";
import { TR_STATUSES, trMatrix, type TrState } from "@/lib/translations";
import { Editor } from "@/components/editor/editor";
import { CoverField, AlbumField, TagPicker } from "@/components/admin/fields";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { SubmitButton } from "@/components/admin/submit-button";
import { StatusBadge, Flash, TrBadge } from "@/components/admin/bits";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { saveArticle, changeStatus, deleteArticle, setTranslationStatus, linkTranslation, unlinkTranslation } from "../actions";
import { addTrending, removeTrending } from "../../trending/actions";
import { hp } from "@/lib/locales";

const FORMATS = ["NEWS", "PHOTO_NEWS", "GALLERY", "INVESTIGATION", "VIDEO", "INTERVIEW", "ANNOUNCEMENT"];
type SP = { e?: string; ok?: string; lang?: string; link?: string };
export default async function Edit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const u = await requirePerm("article.create"); const { t, lang: ui } = await adminT();
  const { id } = await params, sp = await searchParams;
  const a0 = id === "new" ? null : await loadFullArticle(Number(id) || 0);
  const a = a0 && { ...a0, submission: (await db.maybe<{ id: number }>(sql`SELECT "id" FROM "TelegramSubmission" WHERE "articleId" = ${a0.id}`)) };
  if (id !== "new" && (!a || !canViewArticle(u, a))) notFound();
  // One page = one language version of the article. Default: Uzbek Cyrillic (a legacy post that only has another language opens that one); ?lang= picks another.
  const main = a?.translations.find((x) => x.lang === "uz") ?? a?.translations[0];
  const lang: L = isLang(sp.lang ?? "") ? (sp.lang as L) : ((main?.lang as L | undefined) ?? "uz");
  const editable = !a || canEditArticle(u, a), tr = a?.translations.find((x) => x.lang === lang);
  const [cats, sections, projects, tags, log] = await Promise.all([
    db.rows<Category>(sql`SELECT * FROM "Category" ORDER BY "order" ASC, "id" ASC`),
    db.rows<EditorialSection>(sql`SELECT * FROM "EditorialSection" WHERE "active" ORDER BY "order" ASC, "id" ASC`),
    loadProjects(sql`TRUE`, sql`p."id" DESC`, { take: 200 }),
    db.rows<Tag & { n: number }>(sql`SELECT g.*, (SELECT count(*) FROM "_ArticleToTag" j WHERE j."B" = g."id") AS n FROM "Tag" g ORDER BY g."key" ASC`).then((r) => r.map(({ n, ...g }) => ({ ...g, _count: { articles: n } }))),
    a ? db.rows<Activity & { userName: string | null }>(sql`SELECT l.*, u."name" AS "userName" FROM "Activity" l LEFT JOIN "User" u ON u."id" = l."userId" WHERE l."articleId" = ${a.id} ORDER BY l."createdAt" DESC, l."id" DESC LIMIT 12`).then((r) => r.map((l) => ({ ...l, user: l.userName ? { name: l.userName } : null }))) : Promise.resolve([] as (Activity & { user: { name: string } | null })[]),
  ]);
  const next = a ? allowedNext(u, a) : [], dto = (m: NonNullable<typeof a>["cover"]) => m && { id: m.id, path: m.path, kind: m.kind, mime: m.mime, size: m.size, filename: m.filename, alt: m.alt, caption: m.caption, credit: m.credit };
  const mayPublish = can(u, "article.publish") || !!u.canPublish, live = a?.status === "PUBLISHED", mx = trMatrix(a?.translations ?? []), curState: TrState = mx[lang];
  const trOptions = (cur: TrState) => TR_STATUSES.filter((x) => x === cur || x === "DRAFT" || x === "REVIEW" || (x === "PUBLISHED" && mayPublish) || (x === "ARCHIVED" && can(u, "article.archive")));
  const q = (sp.link ?? "").trim().slice(0, 100), groupLangs = new Set(a?.translations.map((x) => x.lang));
  const candidates = a && q && can(u, "article.editAny") ? (await (async () => { const rs = await db.rows<Article>(sql`SELECT a.* FROM "Article" a WHERE a."id" <> ${a.id} AND EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND t."title" ILIKE ${sql.contains(q)}) ORDER BY a."id" DESC LIMIT 30`); const by = groupBy(rs.length ? await db.rows<{ articleId: number; lang: Lang; title: string; slug: string }>(sql`SELECT "articleId", "lang"::text AS lang, "title", "slug" FROM "Translation" WHERE "articleId" = ANY(${sql.ints(rs.map((r) => r.id))}) ORDER BY "id"`) : [], (t) => t.articleId); return rs.map((r) => ({ ...r, translations: by.get(r.id) ?? [] })); })()).filter((c) => c.translations.length === 1 && !groupLangs.has(c.translations[0].lang)).slice(0, 8) : [];
  const hid = (to: string) => <><input type="hidden" name="articleId" value={a!.id} /><input type="hidden" name="to" value={to} /></>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link href="/admin/articles" className="inline-flex items-center gap-1.5 text-sm font-semibold text-mute hover:text-ink"><ArrowLeft className="size-4" aria-hidden />{t("back_to_posts")}</Link>
        <h1 className="text-xl font-extrabold tracking-tight">{a ? t("post_edit_title") : t("post_create_title")}</h1>
        {a && <><StatusBadge s={a.status as Status} />{a.submission && <Badge tone="blue">{t("source_telegram")}</Badge>}<span className="text-xs text-mute">{t("by_author", { name: a.author?.name ?? "—" })}</span>
          <span className="ml-auto flex gap-2">
            {live && tr && <Link href={hp(lang, `/article/${tr.slug}`)} target="_blank" className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-surface px-3.5 py-2 text-sm font-semibold shadow-sm hover:bg-band">{t("post_view_site")}<ExternalLink className="size-3.5" aria-hidden /></Link>}
            <Link href={`/admin/articles/${a.id}/preview?lang=${lang}`} target="_blank" className="inline-flex items-center rounded-lg border border-rule bg-surface px-3.5 py-2 text-sm font-semibold shadow-sm hover:bg-band">{t("preview")}</Link></span></>}
      </div>
      <Flash sp={sp} />
      {a && (
        <Card><CardHeader>{t("translations")}</CardHeader><CardBody className="space-y-4">
          <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">{LANGS.map((l) => { const st = mx[l], row = a.translations.find((x) => x.lang === l); return (
            <li key={l} className={`rounded-xl border p-3 ${l === lang ? "border-accent ring-1 ring-accent/60" : "border-rule"} bg-surface`}>
              <div className="flex items-center justify-between gap-2"><Link href={`/admin/articles/${a.id}?lang=${l}`} className="text-sm font-bold hover:underline" aria-current={l === lang ? "page" : undefined}>{LABEL[l]}</Link><TrBadge s={st} /></div>
              {row ? <p className="mt-1 truncate text-xs text-mute" title={row.title}>{row.title}</p> : <p className="mt-1 text-xs text-mute">{t("tr_missing_hint")}</p>}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {row ? <>{editable && <form action={setTranslationStatus} className="flex items-center gap-1.5"><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="lang" value={l} />
                    <Select name="to" defaultValue={st} aria-label={t("tr_status")} className="!h-8 !w-auto !py-0 text-xs">{trOptions(st).map((x) => <option key={x} value={x}>{t(`trs_${x}`)}</option>)}</Select><SubmitButton size="sm" variant="outline">{t("tr_set")}</SubmitButton></form>}
                  {editable && can(u, "article.editAny") && a.translations.length > 1 && <form action={unlinkTranslation}><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="lang" value={l} /><ConfirmButton size="sm" variant="ghost" title={t("tr_unlink")} message={t("confirm_unlink", { lang: LABEL[l] })} confirmLabel={t("tr_unlink")}>{t("tr_unlink")}</ConfirmButton></form>}</>
                  : <Link href={`/admin/articles/${a.id}?lang=${l}`} className="inline-flex h-8 items-center rounded-lg border border-rule px-3 text-xs font-semibold hover:bg-band">{t("tr_create")}</Link>}
              </div></li>); })}</ul>
          <p className="text-xs text-mute">{t("tr_independent_note")}</p>
          {can(u, "article.editAny") && (
            <details open={!!q} className="rounded-xl border border-rule"><summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-bold">{t("tr_link_existing")}</summary>
              <div className="space-y-3 border-t border-rule p-4"><form className="flex gap-2"><input type="hidden" name="lang" value={lang} /><Input name="link" defaultValue={q} placeholder={t("search_title")} aria-label={t("search_title")} className="max-w-sm" /><SubmitButton variant="outline">{t("find_article")}</SubmitButton></form>
                <p className="text-xs text-mute">{t("tr_link_hint")}</p>
                {q && (candidates.length === 0 ? <p className="text-sm text-mute">{t("no_results")}</p> : <ul className="divide-y divide-rule rounded-xl border border-rule">{candidates.map((c) => <li key={c.id} className="flex items-center gap-2 p-2.5 text-sm"><span className="shrink-0 rounded-md bg-band px-1.5 py-0.5 text-[10.5px] font-bold">{c.translations[0].lang.toUpperCase()}</span><span className="min-w-0 flex-1 truncate">{c.translations[0].title}</span>
                  <form action={linkTranslation}><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="sourceId" value={c.id} /><ConfirmButton size="sm" variant="primary" title={t("tr_link")} message={t("confirm_link", { title: c.translations[0].title })} confirmLabel={t("tr_link")}>{t("tr_link")}</ConfirmButton></form></li>)}</ul>)}
              </div></details>)}
        </CardBody></Card>)}
      {a && !tr && <p className="rounded-xl border border-accent/50 bg-accent/10 p-4 text-sm font-semibold">{t("tr_creating_note", { lang: LABEL[lang] })}</p>}
      {a?.status === "REJECTED" && a.reviewNote && <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm"><strong>{t("rejected_note")}:</strong> {a.reviewNote}</p>}
      {!editable ? <p className="rounded-xl border border-rule bg-band p-4 text-sm">{t("read_only_article")}</p> : (
        <form key={`${a?.id ?? "new"}-${lang}`} action={saveArticle} className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <input type="hidden" name="articleId" value={a?.id ?? 0} />
          {a ? <input type="hidden" name="lang" value={lang} /> : null}
          <input type="hidden" name="syncSections" value="1" /><input type="hidden" name="syncProjects" value="1" />
          {!a && <input type="hidden" name="formKey" value={randomUUID()} />}{/* identifies this one new-article form, so a repeated submit cannot create a second article */}
          <div className="min-w-0 space-y-3">
            <Input name="title" required maxLength={300} defaultValue={tr?.title} placeholder={t("headline")} aria-label={t("headline")} className="h-12 text-xl font-extrabold" />
            <Editor key={`${a?.id ?? "new"}-${lang}`} name="doc" initial={toDoc(tr?.blocks)} required />
            <Field label={t("summary_optional")}><Textarea name="description" rows={2} maxLength={800} defaultValue={tr?.description} /></Field>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Card><CardBody className="space-y-3">
              {/* DOM order matters: pressing Enter in a text field triggers the FIRST submit button, which must be the harmless "save". */}
              <div className="flex flex-col-reverse gap-2">
                <SubmitButton name="intent" value="save" variant={live ? "primary" : "outline"} className="h-11 w-full">{a ? t("post_save_changes") : t("post_save_draft")}</SubmitButton>
                {!live && <SubmitButton name="intent" value="publish" variant="primary" className="h-11 w-full text-[15px]">{mayPublish ? t("post_publish") : t("post_submit_review")}</SubmitButton>}
              </div>
              {!a && <Field label={t("language")}><Select name="lang" defaultValue={isLang(sp.lang ?? "") ? sp.lang : "uz"}>{LANGS.map((l) => <option key={l} value={l}>{LABEL[l]}</option>)}</Select></Field>}
              <Field label={t("tr_status")} hint={t("tr_status_hint")}><Select name="trStatus" defaultValue={curState === "NONE" ? "DRAFT" : curState}>{trOptions(curState).map((x) => <option key={x} value={x}>{t(`trs_${x}`)}</option>)}</Select></Field>
              <Field label={t("category")}><Select name="categoryId" defaultValue={a?.categoryId ?? ""}><option value="">—</option>{cats.map((c) => <option key={c.id} value={c.id}>{loc(c.names, ui) || c.key}</option>)}</Select></Field>
            </CardBody></Card>
            {sections.length > 0 && <Card><CardHeader>{t("editorial_sections")}</CardHeader><CardBody><ul className="space-y-1.5">{sections.map((x) => <li key={x.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="sectionIds" value={x.id} defaultChecked={a?.sections.some((y) => y.id === x.id)} />{loc(x.names, ui) || x.key}</label></li>)}</ul></CardBody></Card>}
            {projects.length > 0 && <Card><CardHeader>{t("special_projects")}</CardHeader><CardBody><ul className="max-h-48 space-y-1.5 overflow-y-auto">{projects.map((x) => <li key={x.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="projectIds" value={x.id} defaultChecked={a?.projects.some((y) => y.projectId === x.id)} /><span className="truncate">{(x.translations.find((y) => y.lang === "uz") ?? x.translations[0])?.title ?? x.key}</span>{x.status !== "PUBLISHED" && <span className="text-[10.5px] text-mute">({t("proj_DRAFT")})</span>}</label></li>)}</ul></CardBody></Card>}
            <Card><CardHeader>{t("cover")}</CardHeader><CardBody><CoverField initial={dto(a?.cover ?? null)} /></CardBody></Card>
            <details className="group rounded-xl border border-rule bg-surface shadow-[var(--shadow-card)]">
              <summary className="cursor-pointer select-none px-5 py-3.5 text-sm font-bold tracking-tight">{t("more_options")}</summary>
              <div className="space-y-4 border-t border-rule p-5">
                <Field label={t("format")}><Select name="format" defaultValue={a?.format ?? "NEWS"}>{FORMATS.map((f) => <option key={f} value={f}>{t(`format_${f}`)}</option>)}</Select></Field>
                <Field label={t("tags")}><TagPicker tags={tags.map((g) => ({ id: g.id, label: loc(g.names, ui) || g.key, count: g._count.articles }))} initial={a?.tags.map((g) => g.id) ?? []} /></Field>
                <Field label={t("album")}><AlbumField initial={(a?.images ?? []).map((i) => dto(i.media)!)} /></Field>
                <Field label={t("slug")} hint={t("slug_hint")}><Input name="slug" defaultValue={tr?.slug} maxLength={100} /></Field>
                <Field label={t("expires_at")} hint={t("expires_hint")}><Input type="datetime-local" name="expiresAt" defaultValue={toLocalInput(a?.expiresAt)} /></Field>
                <Field label={t("seo_title")}><Input name="seoTitle" maxLength={200} defaultValue={tr?.seoTitle ?? ""} /></Field>
                <Field label={t("seo_description")}><Input name="seoDescription" maxLength={400} defaultValue={tr?.seoDescription ?? ""} /></Field>
              </div>
            </details>
          </aside>
        </form>)}
      {a && (
        <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-4">
            {live && <Card><CardBody className="flex flex-wrap items-center gap-3"><form action={changeStatus}>{hid("DRAFT")}<ConfirmButton variant="outline" title={t("post_unpublish")} message={t("confirm_unpublish")} confirmLabel={t("post_unpublish")}>{t("post_unpublish")}</ConfirmButton></form></CardBody></Card>}
            {next.filter((to) => !(live && to === "DRAFT") && to !== "PUBLISHED").length > 0 || (!live && next.includes("PUBLISHED")) || (can(u, "trending.manage") && live) ? (
              <details className="rounded-xl border border-rule bg-surface shadow-[var(--shadow-card)]"><summary className="cursor-pointer select-none px-5 py-3.5 text-sm font-bold tracking-tight">{t("more_publishing")}</summary>
                <div className="space-y-3 border-t border-rule p-5">
                  <div className="flex flex-wrap items-start gap-2">
                    {next.filter((to) => to !== "SCHEDULED" && to !== "REJECTED" && !(live && to === "DRAFT")).map((to) => (
                      <form key={to} action={changeStatus}>{hid(to)}<Button variant="outline">{t(`do_${to}`)}</Button></form>))}
                    {next.includes("REJECTED") && (
                      <form action={changeStatus} className="flex gap-2">{hid("REJECTED")}<Input name="note" placeholder={t("reject_reason")} aria-label={t("reject_reason")} className="w-56" /><Button variant="danger">{t("do_REJECTED")}</Button></form>)}
                    {next.includes("SCHEDULED") && (
                      <form action={changeStatus} className="flex gap-2">{hid("SCHEDULED")}<Input type="datetime-local" name="publishAt" required aria-label={t("publish_at")} className="w-56" /><Button variant="outline">{t("do_SCHEDULED")}</Button></form>)}
                  </div>
                  {a.status === "SCHEDULED" && <p className="text-sm text-mute">{t("scheduled_for", { date: fmtDateTime(a.publishedAt, ui) })}</p>}
                  {can(u, "trending.manage") && live && (
                    <form action={a.trending ? removeTrending : addTrending}><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="back" value={`/admin/articles/${a.id}`} />
                      <Button variant="outline">{a.trending ? t("remove_trending") : t("add_trending")}</Button></form>)}
                </div></details>) : null}
            {log.length > 0 && <details className="rounded-xl border border-rule bg-surface shadow-[var(--shadow-card)]"><summary className="cursor-pointer select-none px-5 py-3.5 text-sm font-bold tracking-tight">{t("article_history")}</summary><ul className="divide-y divide-rule border-t border-rule px-5 text-sm">{log.map((l) => <li key={l.id} className="flex justify-between gap-3 py-1.5"><span>{l.user?.name ?? t("system")}: {l.action}</span><span className="shrink-0 text-xs text-mute">{fmtDateTime(l.createdAt, ui)}</span></li>)}</ul></details>}
          </div>
          {can(u, "article.delete") && (
            <Card className="self-start"><CardHeader>{t("danger_zone")}</CardHeader><CardBody>
              <form action={deleteArticle}><input type="hidden" name="articleId" value={a.id} />
                <ConfirmButton variant="danger" className="w-full" title={t("confirm_title_delete")} message={`${t("confirm_delete_post", { title: tr?.title ?? main?.title ?? `#${a.id}` })}${live ? `\n\n${t("confirm_delete_published")}` : ""}`}>{t("delete")}</ConfirmButton></form>
            </CardBody></Card>)}
        </div>)}
    </div>
  );
}
