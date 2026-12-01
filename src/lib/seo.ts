import { LANGS, HREFLANG, hp, type L } from "./locales";
import { SITE_URL } from "./settings";
/** Absolute URL of a page in a language (the default language has no prefix, see hp). */
export const abs = (lang: L, path = ""): string => `${SITE_URL}${hp(lang, path)}`;
/** Canonical + hreflang alternates for a page that exists in every language under the same relative path. x-default is the unprefixed (Uzbek Cyrillic) URL. */
export const alternatesFor = (lang: L, rest: string): { canonical: string; languages: Record<string, string> } => ({ canonical: abs(lang, rest), languages: { ...Object.fromEntries(LANGS.map((l) => [HREFLANG[l], abs(l, rest)])), "x-default": abs("uz", rest) } });
