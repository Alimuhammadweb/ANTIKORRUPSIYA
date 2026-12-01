import { LANGS, type L } from "./i18n";
import { uzCyrToLat } from "./locales";
import { slugify } from "./slug";
export type Loc = Record<L, string>;
export const readLoc = (f: FormData, field: string, max = 200): Loc => Object.fromEntries(LANGS.map((l) => [l, String(f.get(`${field}_${l}`) ?? "").trim().slice(0, max)])) as Loc;
/**
 * One-language editing (Uzbek Cyrillic). Reads `${field}_uz`, keeps any existing en/ru value untouched so old content and the
 * public language pages still work, and fills missing languages with the Uzbek text. Never drops stored data.
 */
export function readUz(f: FormData, field: string, existing: unknown, max = 200): Loc {
  const uz = String(f.get(`${field}_uz`) ?? "").trim().slice(0, max), old = (existing ?? {}) as Partial<Loc>;
  return { uz, uzl: old.uzl || uzCyrToLat(uz), qq: old.qq || uz, qqc: old.qqc || uz, en: old.en || uz, ru: old.ru || uz };
}
/** Slugs for one-language editing: uz from the typed value or the name; other languages keep their stored slug (or follow uz). */
export function buildUzSlugs(name: string, typed: string, existing: unknown): Loc | null {
  const uz = slugify(typed || name); if (!uz) return null; const old = (existing ?? {}) as Partial<Loc>;
  return { uz, uzl: old.uzl || uz, qq: old.qq || uz, qqc: old.qqc || uz, en: old.en || uz, ru: old.ru || uz };
}
/** Localized slugs: typed value, else generated from the name. Returns null if any language ends up empty. */
export function buildSlugs(names: Loc, typed: Loc): Loc | null {
  const out = {} as Loc; for (const l of LANGS) { const s = slugify(typed[l] || names[l]); if (!s) return null; out[l] = s; } return out;
}
/** Is any slug already used by another item (in the same language) or equal to another item's key? */
export function slugClash(slugs: Loc, others: { key: string; slugs: unknown }[]): boolean {
  return others.some((o) => LANGS.some((l) => ((o.slugs as Partial<Loc> | null)?.[l] ?? o.key) === slugs[l]));
}

/** Six-language editing: reads `${field}_${lang}` for every language. Empty languages are simply not stored (the site then falls back explicitly, see UI_FALLBACK). Stored values of languages that are NOT in the form are kept. */
export function readAllLocales(f: FormData, field: string, existing: unknown, max = 200): Partial<Loc> {
  const old = (existing ?? {}) as Partial<Loc>, out: Partial<Loc> = {};
  for (const l of LANGS) { const key = `${field}_${l}`; if (f.has(key)) { const v = String(f.get(key) ?? "").trim().slice(0, max); if (v) out[l] = v; } else if (old[l]) out[l] = old[l]; }
  return out;
}
/** Slugs for six-language editing: typed slug, else the stored one, else slug of that language's name, else (name missing) the Uzbek slug. Null when even the Uzbek slug cannot be built. */
export function buildAllSlugs(f: FormData, names: Partial<Loc>, existing: unknown): Loc | null {
  const old = (existing ?? {}) as Partial<Loc>, uz = slugify(String(f.get("slug_uz") ?? "") || names.uz || ""); if (!uz) return null;
  const out = { uz } as Loc;
  for (const l of LANGS) if (l !== "uz") out[l] = slugify(String(f.get(`slug_${l}`) ?? "")) || old[l] || (names[l] ? slugify(names[l]!) : "") || uz; // a stored slug is kept unless the editor types a new one (URLs must not change on every save)
  return out;
}
