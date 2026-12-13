import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { db, sql, type Sql } from "@/lib/db";
import { categoriesByIds, authorNames, slimTranslations } from "@/lib/rel";
import type { Article, Category, EditorialSection } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { adminT } from "@/lib/admin-i18n";
import { allowedNext, STATUSES, type Status } from "@/lib/workflow";
import { StatusBadge, PageHead, AdminPager, Flash, TrDots } from "@/components/admin/bits";
import { LANGS, LABEL, isLang } from "@/lib/locales";
import { TR_STATUSES, trMatrix, isTrStatus } from "@/lib/translations";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/field";
import { fmtDateTime, loc, type L } from "@/lib/i18n";
import { changeStatus, deleteArticle } from "./actions";
import { hp } from "@/lib/locales";

const PER = 20, TABS = ["", "PUBLISHED", "DRAFT"] as const;
type SP = { q?: string; status?: string; page?: string; e?: string; ok?: string; lang?: string; tr?: string; cat?: string; sec?: string };
/** Posts: the one place for everything, whether it came from the admin panel or the Telegram bot. */
export default async function Articles({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requirePerm(); const { t, lang } = await adminT(); const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1), q = (sp.q ?? "").trim().slice(0, 100), status = STATUSES.includes(sp.status as Status) ? (sp.status as Status) : undefined;
  // filters: language (+ state of that language's version, or "missing"), category (rubric), editorial section, status, search
  const fl = isLang(sp.lang ?? "") ? (sp.lang as L) : undefined, ftr = sp.tr === "missing" || isTrStatus(sp.tr) ? sp.tr : undefined, cat = Number(sp.cat) || undefined, sec = Number(sp.sec) || undefined;
  const and: Sql[] = [], like = sql.contains(q);
  if (q) and.push(sql`EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND (t."title" ILIKE ${like} OR t."slug" ILIKE ${like}))`);
  if (fl && ftr === "missing") and.push(sql`NOT EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND t."lang" = ${fl})`);
  else if (fl) and.push(sql`EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND t."lang" = ${fl} ${isTrStatus(ftr) ? sql`AND t."status" = ${ftr}` : sql``})`);
  const where = sql.and([can(u, "article.editAny") ? null : sql`a."authorId" = ${u.id}`, status ? sql`a."status" = ${status}` : null, cat ? sql`a."categoryId" = ${cat}` : null,
    sec ? sql`EXISTS (SELECT 1 FROM "_ArticleToEditorialSection" j WHERE j."A" = a."id" AND j."B" = ${sec})` : null, ...and]);
  const [cats, secs] = await Promise.all([db.rows<Category>(sql`SELECT * FROM "Category" ORDER BY "order" ASC, "id" ASC`), db.rows<EditorialSection>(sql`SELECT * FROM "EditorialSection" ORDER BY "order" ASC, "id" ASC`)]);
  const [rows, total] = await Promise.all([
    (async () => {
      const arts = await db.rows<Article & { tg: number | null }>(sql`SELECT a.*, (SELECT s."id" FROM "TelegramSubmission" s WHERE s."articleId" = a."id") AS tg FROM "Article" a WHERE ${where} ORDER BY a."createdAt" DESC, a."id" DESC LIMIT ${PER} OFFSET ${(page - 1) * PER}`);
      const [withTr, cs, au] = await Promise.all([slimTranslations(arts), categoriesByIds(arts.map((x) => x.categoryId)), authorNames(arts.map((x) => x.authorId))]);
      return withTr.map((x) => ({ ...x, category: x.categoryId ? cs.get(x.categoryId) ?? null : null, author: x.authorId ? au.get(x.authorId) ?? null : null, submission: x.tg ? { id: x.tg } : null }));
    })(),
    db.count(sql`SELECT count(*) FROM "Article" a WHERE ${where}`),
  ]);
  const keep = { ...(q ? { q } : {}), ...(fl ? { lang: fl } : {}), ...(ftr ? { tr: ftr } : {}), ...(cat ? { cat: String(cat) } : {}), ...(sec ? { sec: String(sec) } : {}) };
  const tab = (s: string) => `/admin/articles?${new URLSearchParams({ ...keep, ...(s ? { status: s } : {}) })}`;
  const filtered = !!(q || fl || ftr || cat || sec || status);
  return (
    <div>
      <PageHead title={t("nav_articles")} sub={t("posts_sub")}>{can(u, "article.create") && <Link href="/admin/articles/new"><Button variant="primary">{t("post_create_title")}</Button></Link>}</PageHead>
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex gap-1 rounded-full border border-rule bg-surface p-1 shadow-sm" role="group">{TABS.map((s) => <Link key={s} href={tab(s)} aria-current={(status ?? "") === s ? "page" : undefined} className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${(status ?? "") === s ? "bg-navy text-white dark:bg-accent dark:text-navy" : "text-mute hover:text-ink"}`}>{s ? t(`status_${s}`) : t("tab_all")}</Link>)}</div>
        <form className="ml-auto flex flex-wrap items-center gap-2" role="search">{status && <input type="hidden" name="status" value={status} />}
          <Select name="lang" defaultValue={fl ?? ""} aria-label={t("language")} className="!w-auto"><option value="">{t("all_languages")}</option>{LANGS.map((l) => <option key={l} value={l}>{LABEL[l]}</option>)}</Select>
          <Select name="tr" defaultValue={ftr ?? ""} aria-label={t("tr_status")} className="!w-auto"><option value="">{t("any_tr_state")}</option><option value="missing">{t("trs_NONE")}</option>{TR_STATUSES.map((x) => <option key={x} value={x}>{t(`trs_${x}`)}</option>)}</Select>
          <Select name="cat" defaultValue={cat ?? ""} aria-label={t("category")} className="!w-auto"><option value="">{t("all_categories")}</option>{cats.map((c) => <option key={c.id} value={c.id}>{loc(c.names, lang as L) || c.key}</option>)}</Select>
          <Select name="sec" defaultValue={sec ?? ""} aria-label={t("editorial_sections")} className="!w-auto"><option value="">{t("all_sections")}</option>{secs.map((c) => <option key={c.id} value={c.id}>{loc(c.names, lang as L) || c.key}</option>)}</Select>
          <Input name="q" defaultValue={q} placeholder={t("search_title")} aria-label={t("search_title")} className="w-56" /><Button>{t("filter")}</Button>{filtered && <Link href="/admin/articles" className="text-sm font-semibold text-mute hover:text-ink">{t("reset_filters")}</Link>}</form>
      </div>
      <div className="tbl-wrap">
        <table className="tbl"><thead><tr><th>{t("title")}</th><th>{t("translations")}</th><th>{t("status")}</th><th>{t("col_source")}</th><th>{t("category")}</th><th>{t("author")}</th><th>{t("updated")}</th><th /></tr></thead>
          <tbody>{rows.map((a) => {
            const tr = a.translations.find((x) => x.lang === "uz") ?? a.translations[0], title = tr?.title ?? `#${a.id}`, next = allowedNext(u, a), live = a.status === "PUBLISHED";
            const hid = (to: string) => <><input type="hidden" name="articleId" value={a.id} /><input type="hidden" name="to" value={to} /><input type="hidden" name="back" value="list" /></>;
            return (
              <tr key={a.id}><td className="max-w-sm p-2"><Link href={`/admin/articles/${a.id}`} className="font-semibold hover:underline">{title}</Link></td><td><TrDots articleId={a.id} matrix={trMatrix(a.translations)} /></td><td><StatusBadge s={a.status} /></td>
                <td>{a.submission ? <Badge tone="blue">{t("source_telegram")}</Badge> : <span className="text-xs text-mute">{t("source_admin")}</span>}</td>
                <td className="text-mute">{a.category ? loc(a.category.names, lang as L) : "—"}</td><td className="text-mute">{a.author?.name ?? "—"}</td><td className="text-xs text-mute">{fmtDateTime(a.updatedAt, lang as L)}</td>
                <td><div className="flex items-center justify-end gap-1.5">
                  <Link href={`/admin/articles/${a.id}`} className="inline-flex h-8 items-center rounded-lg border border-rule bg-surface px-3 text-xs font-semibold shadow-sm hover:bg-band">{t("edit")}</Link>
                  {live && tr && tr.status === "PUBLISHED" && <Link href={hp(tr.lang, `/article/${tr.slug}`)} target="_blank" aria-label={t("post_view_site")} title={t("post_view_site")} className="grid size-8 place-items-center rounded-lg border border-rule bg-surface shadow-sm hover:bg-band"><ExternalLink className="size-3.5" aria-hidden /></Link>}
                  {!live && next.includes("PUBLISHED") && <form action={changeStatus}>{hid("PUBLISHED")}<SubmitButton size="sm" variant="primary">{t("post_publish")}</SubmitButton></form>}
                  {live && next.includes("DRAFT") && <form action={changeStatus}>{hid("DRAFT")}<ConfirmButton size="sm" variant="outline" title={t("post_unpublish")} message={t("confirm_unpublish")} confirmLabel={t("post_unpublish")}>{t("post_unpublish")}</ConfirmButton></form>}
                  {can(u, "article.delete") && <form action={deleteArticle}><input type="hidden" name="articleId" value={a.id} /><ConfirmButton size="sm" variant="danger" title={t("confirm_title_delete")} message={`${t("confirm_delete_post", { title })}${live ? `\n\n${t("confirm_delete_published")}` : ""}`}>{t("delete")}</ConfirmButton></form>}
                </div></td></tr>); })}
            {!rows.length && <tr><td colSpan={8} className="p-8 text-center text-mute">{filtered ? t("no_results") : t("no_articles")}</td></tr>}</tbody></table>
      </div>
      <AdminPager base="/admin/articles" params={{ ...keep, status }} page={page} pages={Math.max(1, Math.ceil(total / PER))} prev={t("prev")} next={t("next")} />
    </div>
  );
}
