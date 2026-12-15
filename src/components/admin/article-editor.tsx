import Link from "next/link";
import { randomUUID } from "crypto";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye, ExternalLink } from "lucide-react";
import { db, sql } from "@/lib/db";
import { loadFullArticle } from "@/lib/article-load";
import { requirePerm } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { adminT } from "@/lib/admin-i18n";
import { allowedNext, canEditArticle, canViewArticle, type Status } from "@/lib/workflow";
import { LANGS, LABEL, isLang, hp, type L } from "@/lib/locales";
import { loc } from "@/lib/i18n";
import { toDoc, EMPTY_DOC } from "@/lib/blocks";
import { toLocalInput } from "@/lib/time";
import { trMatrix, TR_STATUSES, type TrStatus } from "@/lib/translations";
import type { Category, EditorialSection, Media, SpecialProject, SpecialProjectTranslation, Tag } from "@/lib/types";
import { Flash, StatusBadge, TrDots } from "@/components/admin/bits";
import { CoverField, AlbumField, TagPicker } from "@/components/admin/fields";
import { SubmitButton } from "@/components/admin/submit-button";
import { Editor } from "@/components/editor/editor";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import type { MediaDTO } from "@/components/media-client";
import { saveArticle, changeStatus, setTranslationStatus } from "@/app/admin/(panel)/articles/actions";

type SP = { e?: string; ok?: string; lang?: string; format?: string };
const FORMATS = ["NEWS", "PHOTO_NEWS", "GALLERY", "INVESTIGATION", "VIDEO", "INTERVIEW", "ANNOUNCEMENT"] as const;
const dto = (m: Media | null | undefined): MediaDTO | null => (m ? { id: m.id, path: m.path, kind: m.kind, mime: m.mime, size: m.size, filename: m.filename, alt: m.alt, caption: m.caption, credit: m.credit } : null);

/** The post editor, shared by two routes: app/admin/(panel)/articles/new/page.tsx (create) and app/admin/(panel)/articles/[id]/page.tsx (edit one language version).
 *  Saving, publishing and every permission rule live in @/lib/article-save (server side); this page only renders the form. */
export type EditorSearchParams = SP;
export async function ArticleEditor({ rawId, searchParams }: { rawId: string; searchParams: Promise<SP> }) {
  const u = await requirePerm("article.create"); const { t, lang: ui } = await adminT();
  const sp = await searchParams, isNew = rawId === "new";
  const a = isNew ? null : await loadFullArticle(Number(rawId) || 0);
  if (!isNew && (!a || !canViewArticle(u, a))) notFound();
  const editable = !a || canEditArticle(u, a);

  // language of the version being edited (same rule the save action applies)
  let lang: L = "uz";
  if (isLang(sp.lang ?? "")) lang = sp.lang as L;
  else if (a && a.translations.length && !a.translations.some((x) => x.lang === "uz")) lang = a.translations[0].lang as L;
  const tr = a?.translations.find((x) => x.lang === lang) ?? null;
  const base = a?.translations.find((x) => x.lang === "uz") ?? a?.translations[0] ?? null;

  const [cats, tags, secs, projTrs, projs] = await Promise.all([
    db.rows<Category>(sql`SELECT * FROM "Category" WHERE "active" = TRUE OR "id" = ${a?.categoryId ?? 0} ORDER BY "order" ASC, "id" ASC`),
    db.rows<Tag>(sql`SELECT * FROM "Tag" ORDER BY "id" ASC`),
    can(u, "article.editAny") ? db.rows<EditorialSection>(sql`SELECT * FROM "EditorialSection" WHERE "kind" = 'EDITORIAL' ORDER BY "order" ASC, "id" ASC`) : [],
    can(u, "article.editAny") ? db.rows<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" ORDER BY "id" ASC`) : [],
    can(u, "article.editAny") ? db.rows<SpecialProject>(sql`SELECT * FROM "SpecialProject" ORDER BY "id" DESC`) : [],
  ]);
  const projName = (p: SpecialProject) => { const l = projTrs.filter((x) => x.projectId === p.id); return (l.find((x) => x.lang === "uz") ?? l[0])?.title ?? p.key; };
  const format = a?.format ?? ((FORMATS as readonly string[]).includes(sp.format ?? "") ? (sp.format as (typeof FORMATS)[number]) : "NEWS");
  const mayPublish = can(u, "article.publish") || !!u.canPublish;
  const live = a?.status === "PUBLISHED";
  const next = a ? allowedNext(u, a) : [];
  const formKey = isNew ? randomUUID() : "";
  const nextExtra = next.filter((s) => s !== "PUBLISHED" && !(s === "DRAFT" && live) && s !== "PENDING");
  const dlang = (l: L) => (l === "uzl" ? "uz-Latn" : l === "qq" ? "kaa-Latn" : l === "qqc" ? "kaa-Cyrl" : l === "uz" ? "uz-Cyrl" : l);
  const flashSp = { e: sp.e, ok: sp.ok };

  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/articles" className="inline-flex items-center gap-1.5 text-sm font-semibold text-mute hover:text-ink"><ArrowLeft className="size-4" aria-hidden />{t("back_to_posts")}</Link>
        <h1 className="text-xl font-extrabold tracking-tight">{a ? t("post_edit_title") : t("post_create_title")}</h1>
        {a && <StatusBadge s={a.status as Status} />}
        {a && <span className="ml-auto flex items-center gap-2">
          <Link href={`/admin/articles/${a.id}/preview?lang=${lang}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold shadow-sm hover:bg-band"><Eye className="size-3.5" aria-hidden />{t("preview")}</Link>
          {live && tr && tr.status === "PUBLISHED" && <Link href={hp(tr.lang as L, `/article/${tr.slug}`)} target="_blank" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold shadow-sm hover:bg-band"><ExternalLink className="size-3.5" aria-hidden />{t("post_view_site")}</Link>}
        </span>}
      </div>
      <Flash sp={flashSp} />

      {a && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("translations")}>
          <TrDots articleId={a.id} matrix={trMatrix(a.translations)} />
          <span className="text-sm font-semibold text-mute">{LABEL[lang]}{tr ? "" : ` — ${t("trs_NONE")}`}</span>
        </div>
      )}
      {!editable && <p className="rounded-xl border border-rule bg-band p-3.5 text-sm text-mute">{t("read_only_article")}</p>}

      {editable ? (
        <form action={saveArticle} className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <input type="hidden" name="articleId" value={a?.id ?? 0} />
          <input type="hidden" name="lang" value={lang} />
          {isNew && <input type="hidden" name="formKey" value={formKey} />}
          <input type="hidden" name="syncSections" value={can(u, "article.editAny") ? "1" : "0"} />
          <input type="hidden" name="syncProjects" value={can(u, "article.editAny") ? "1" : "0"} />
          <input type="hidden" name="format" value={format} />

          <div className="min-w-0 space-y-4">
            <Card><CardBody className="space-y-4">
              <Field label={t("headline")}><Input name="title" required maxLength={300} defaultValue={tr?.title ?? ""} lang={dlang(lang)} className="h-12 text-lg font-semibold" autoFocus={isNew} /></Field>
              <Field label={t("summary_optional")}><Textarea name="description" rows={2} maxLength={800} defaultValue={tr?.description ?? ""} lang={dlang(lang)} /></Field>
            </CardBody></Card>
            <div><label className="mb-1.5 block text-xs font-semibold text-mute">{t("article_body")}</label><Editor name="doc" initial={tr ? toDoc(tr.blocks) : EMPTY_DOC} required /></div>
            <details className="rounded-xl border border-rule bg-surface shadow-[var(--shadow-card)]">
              <summary className="cursor-pointer select-none px-5 py-3 text-sm font-bold">{t("more_options")}</summary>
              <div className="space-y-3 border-t border-rule p-5">
                <Field label={t("slug")} hint={t("slug_hint")}><Input name="slug" maxLength={100} defaultValue={tr?.slug ?? ""} /></Field>
                <Field label={t("seo_title")}><Input name="seoTitle" maxLength={200} defaultValue={tr?.seoTitle ?? ""} /></Field>
                <Field label={t("seo_description")}><Input name="seoDescription" maxLength={400} defaultValue={tr?.seoDescription ?? ""} /></Field>
                {a && tr && <Field label={t("tr_status")} hint={t("tr_status_hint")}>
                  <Select name="trStatus" defaultValue={tr.status}>{TR_STATUSES.map((s) => <option key={s} value={s} disabled={s === "PUBLISHED" && !mayPublish}>{t(`trs_${s}`)}</option>)}</Select></Field>}
              </div>
            </details>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Card><CardBody className="space-y-2.5">
              <SubmitButton name="intent" value="save" variant="outline" className="h-11 w-full">{a ? (tr ? t("post_save_changes") : t("save_lang", { lang: LABEL[lang] })) : t("post_save_draft")}</SubmitButton>
              {!live && <SubmitButton name="intent" value="publish" variant="primary" className="h-11 w-full">{mayPublish ? t("post_publish") : t("post_submit_review")}</SubmitButton>}
            </CardBody></Card>

            <Card><CardHeader>{t("category")}</CardHeader><CardBody>
              <Select name="categoryId" defaultValue={a?.categoryId ?? ""} aria-label={t("category")}><option value="">—</option>{cats.map((c) => <option key={c.id} value={c.id}>{loc(c.names, ui as L) || c.key}</option>)}</Select>
            </CardBody></Card>
            <Card><CardHeader>{t("cover")}</CardHeader><CardBody><CoverField initial={dto(a?.cover)} /></CardBody></Card>
            <Card><CardHeader>{t("album")}</CardHeader><CardBody><AlbumField initial={(a?.images ?? []).map((x) => dto(x.media)!).filter(Boolean)} /></CardBody></Card>
            <Card><CardHeader>{t("tags")}</CardHeader><CardBody><TagPicker tags={tags.map((g) => ({ id: g.id, label: loc(g.names, ui as L) || g.key }))} initial={(a?.tags ?? []).map((g) => g.id)} /></CardBody></Card>

            {secs.length > 0 && <Card><CardHeader>{t("editorial_sections")}</CardHeader><CardBody className="space-y-1.5">
              {secs.map((s) => <label key={s.id} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" name="sectionIds" value={s.id} defaultChecked={a?.sections.some((x) => x.id === s.id)} />{loc(s.names, ui as L) || s.key}</label>)}
            </CardBody></Card>}
            {projs.length > 0 && <Card><CardHeader>{t("special_projects")}</CardHeader><CardBody className="space-y-1.5">
              {projs.map((p) => <label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" name="projectIds" value={p.id} defaultChecked={a?.projects.some((x) => x.projectId === p.id)} />{projName(p)}</label>)}
            </CardBody></Card>}
            {format === "ANNOUNCEMENT" && <Card><CardHeader>{t("expires_at")}</CardHeader><CardBody>
              <Input type="datetime-local" name="expiresAt" defaultValue={toLocalInput(a?.expiresAt)} aria-label={t("expires_at")} /><p className="mt-1.5 text-xs text-mute">{t("expires_hint")}</p>
            </CardBody></Card>}
          </aside>
        </form>
      ) : base && <p className="text-lg font-bold">{base.title}</p>}

      {a && (
        <Card><CardHeader>{t("translations")}</CardHeader><CardBody className="space-y-4">
          <p className="text-sm text-mute">{t("other_languages_hint")}</p>
          <div className="flex flex-wrap gap-2">{LANGS.map((l) => {
            const has = a.translations.some((x) => x.lang === l);
            return <Link key={l} href={`/admin/articles/${a.id}?lang=${l}`} aria-current={l === lang ? "page" : undefined} className={`inline-flex h-9 items-center rounded-lg border px-3 text-sm font-semibold ${l === lang ? "border-navy bg-navy text-white dark:border-accent dark:bg-accent dark:text-navy" : "border-rule bg-surface hover:bg-band"}`}>{has ? t("edit_translation", { lang: LABEL[l] }) : t("add_translation", { lang: LABEL[l] })}</Link>;
          })}</div>
          {tr && editable && (
            <form action={setTranslationStatus} className="flex flex-wrap items-center gap-2"><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="lang" value={lang} />
              <Select name="to" defaultValue={tr.status} className="!w-auto" aria-label={t("tr_status")}>{TR_STATUSES.map((s: TrStatus) => <option key={s} value={s} disabled={s === "PUBLISHED" && !mayPublish}>{t(`trs_${s}`)}</option>)}</Select>
              <SubmitButton variant="outline" size="sm">{t("tr_set")}</SubmitButton></form>)}
        </CardBody></Card>
      )}

      {a && (live || nextExtra.length > 0) && (
        <details className="rounded-xl border border-rule bg-surface shadow-[var(--shadow-card)]">
          <summary className="cursor-pointer select-none px-5 py-3 text-sm font-bold">{t("more_publishing")}</summary>
          <div className="flex flex-wrap items-start gap-3 border-t border-rule p-5">
            {live && next.includes("DRAFT") && <form action={changeStatus}><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="to" value="DRAFT" /><SubmitButton size="sm" variant="outline">{t("post_unpublish")}</SubmitButton></form>}
            {nextExtra.map((s) => (
              <form key={s} action={changeStatus} className="flex flex-wrap items-center gap-2"><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="to" value={s} />
                {s === "SCHEDULED" && <Input type="datetime-local" name="publishAt" required aria-label={t("publish_at")} className="!w-auto" />}
                {s === "REJECTED" && <Input name="note" maxLength={1000} placeholder={t("reject_reason")} aria-label={t("reject_reason")} className="!w-64" />}
                <SubmitButton size="sm" variant={s === "REJECTED" ? "danger" : "outline"}>{t(`do_${s}`)}</SubmitButton></form>))}
          </div>
        </details>
      )}
    </div>
  );
}
