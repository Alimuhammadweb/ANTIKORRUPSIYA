import Link from "next/link";
import { db, sql } from "@/lib/db";
import type { EditorialSection } from "@/lib/types";
import { requirePerm } from "@/lib/auth";
import { adminT } from "@/lib/admin-i18n";
import { loc } from "@/lib/i18n";
import { LANGS } from "@/lib/locales";
import { Flash, PageHead } from "@/components/admin/bits";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { LocaleFields } from "@/components/admin/locale-fields";
import { SubmitButton } from "@/components/admin/submit-button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { saveSection, deleteSection } from "./actions";

/** Editorial sections: investigation, public appeals, fact-check, official relations, "Natija bor!", author's tribune. Not categories (topics): sections are kinds of editorial output. */
export default async function Sections({ searchParams }: { searchParams: Promise<{ edit?: string; new?: string; e?: string; ok?: string }> }) {
  await requirePerm("taxonomy.manage"); const { t, lang } = await adminT(); const sp = await searchParams;
  const rows = (await db.rows<EditorialSection & { n: number }>(sql`SELECT x.*, (SELECT count(*) FROM "_ArticleToEditorialSection" j WHERE j."B" = x."id") AS n FROM "EditorialSection" x ORDER BY x."order" ASC, x."id" ASC`)).map(({ n, ...r }) => ({ ...r, _count: { articles: n } }));
  const cur = rows.find((r) => r.id === Number(sp.edit)), form = cur || sp.new;
  const j = (v: unknown) => (v ?? {}) as Record<string, string>;
  return (
    <div className="max-w-4xl">
      <PageHead title={t("nav_sections")} sub={t("sections_sub")}><Link href="/admin/sections?new=1"><Button variant="primary">{t("new_section")}</Button></Link></PageHead><Flash sp={sp} />
      {form && (
        <Card className="mb-6"><CardHeader>{cur ? t("edit") : t("new_section")}</CardHeader><CardBody>
          <form action={saveSection} className="space-y-4"><input type="hidden" name="id" value={cur?.id ?? 0} />
            {!cur && <Field label={t("key")} hint={t("key_hint")}><Input name="key" maxLength={60} className="max-w-xs" /></Field>}
            <LocaleFields names={j(cur?.names)} slugs={j(cur?.slugs)} descriptions={j(cur?.descriptions)} />
            <div className="flex flex-wrap items-center gap-4"><Field label={t("display_order")}><Input type="number" name="order" min={0} defaultValue={cur?.order ?? rows.length + 1} className="w-28" /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={cur?.active ?? true} />{t("active")}</label></div>
            <div className="flex gap-2"><SubmitButton variant="primary">{t("save")}</SubmitButton><Link href="/admin/sections" className="inline-flex h-10 items-center rounded-lg border border-rule bg-surface px-4 text-sm font-semibold shadow-sm transition-colors hover:bg-band">{t("cancel")}</Link></div></form></CardBody></Card>)}
      {rows.length === 0 ? <p className="rounded-xl border border-dashed border-rule bg-band/50 p-10 text-center text-mute">{t("no_sections")}</p> : (
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>#</th><th>{t("name")}</th><th>{t("key")}</th><th>{t("translations")}</th><th>{t("status")}</th><th className="text-right">{t("nav_articles")}</th><th /></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id}><td className="text-mute">{c.order}</td><td className="font-semibold">{loc(c.names, lang) || c.key}</td><td className="text-mute">{c.key}</td>
              <td className="text-xs text-mute">{LANGS.filter((l) => j(c.names)[l]).map((l) => l.toUpperCase()).join(" · ")}</td>
              <td><Badge tone={c.active ? "green" : "gray"}>{c.active ? t("active") : t("inactive")}</Badge></td><td className="text-right tabular-nums">{c._count.articles}</td>
              <td className="flex justify-end gap-2 p-2"><Link href={`/admin/sections?edit=${c.id}`} className="rounded-lg border border-rule bg-surface px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors hover:bg-band">{t("edit")}</Link>
                <form action={deleteSection}><input type="hidden" name="id" value={c.id} /><ConfirmButton message={t("confirm_delete_section", { n: c._count.articles })} size="sm" variant="danger">{t("delete")}</ConfirmButton></form></td></tr>))}</tbody></table></div>)}
    </div>
  );
}
