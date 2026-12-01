import { LANGS, LABEL } from "@/lib/locales";
import { adminT } from "@/lib/admin-i18n";
import { Field, Input, Textarea } from "@/components/ui/field";
type V = Partial<Record<string, string>>;
/** Name / slug / description for all six languages. Uzbek Cyrillic is always visible (required); the other five sit in collapsible blocks, open when they already hold something.
 *  Field names: name_<lang>, slug_<lang>, desc_<lang>. A language left empty is simply not stored. */
export async function LocaleFields({ names, slugs, descriptions, withDescription = true }: { names?: V; slugs?: V; descriptions?: V; withDescription?: boolean }) {
  const { t } = await adminT();
  return (
    <div className="space-y-3">
      {LANGS.map((l) => {
        const filled = !!(names?.[l] || slugs?.[l] || descriptions?.[l]), body = (
          <div className="space-y-3">
            <Field label={t("name")}><Input name={`name_${l}`} required={l === "uz"} maxLength={120} defaultValue={names?.[l] ?? ""} lang={l === "uzl" ? "uz-Latn" : l === "qq" ? "kaa-Latn" : l === "qqc" ? "kaa-Cyrl" : l === "uz" ? "uz-Cyrl" : l} /></Field>
            <Field label={t("slug")} hint={l === "uz" ? t("slug_hint") : undefined}><Input name={`slug_${l}`} maxLength={100} defaultValue={slugs?.[l] ?? ""} /></Field>
            {withDescription && <Field label={t("description")}><Textarea name={`desc_${l}`} rows={2} maxLength={600} defaultValue={descriptions?.[l] ?? ""} /></Field>}
          </div>);
        return l === "uz" ? <fieldset key={l} className="space-y-3"><legend className="mb-2 text-sm font-bold">{LABEL[l]} <span className="font-normal text-mute">· {t("required")}</span></legend>{body}</fieldset>
          : <details key={l} open={filled} className="rounded-xl border border-rule bg-surface"><summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-bold">{LABEL[l]}{filled ? " ✓" : ""}</summary><div className="border-t border-rule p-4">{body}</div></details>;
      })}
    </div>
  );
}
