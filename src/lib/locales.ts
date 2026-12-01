/** The six site locales. `uz` (Uzbek Cyrillic) is the original locale and keeps its URL /uz.
 *  Uzbek and Karakalpak, Cyrillic and Latin, are independent content locales with their own articles, slugs and SEO. */
export const LANGS = ["uz", "uzl", "qq", "qqc", "ru", "en"] as const;
export type L = (typeof LANGS)[number];
export const isLang = (s: string): s is L => (LANGS as readonly string[]).includes(s);
export const DEFAULT_LANG: L = "uz";
/** Public URL path of a page in a language. The default language (Uzbek Cyrillic) has NO prefix: hp("uz", "/latest") = "/latest", hp("uz") = "/"; every other language keeps its prefix: hp("ru", "/latest") = "/ru/latest", hp("ru") = "/ru".
 *  Every internal link, canonical, hreflang and sitemap URL goes through this one function. `path` is "" / "/" or starts with "/" (it may carry a query string). */
export const hp = (lang: L, path = ""): string => { const rest = path === "/" ? "" : path; return (lang === DEFAULT_LANG ? rest : `/${lang}${rest}`) || "/"; };
/** Inverse of hp(): split a browser path into its language and the path inside that language. "/ru/latest" -> ["ru", "/latest"]; "/latest" -> ["uz", "/latest"]; a legacy "/uz/latest" -> ["uz", "/latest"]. */
export function splitPath(pathname: string): [L, string] {
  const segs = pathname.split("/").filter(Boolean), first = segs[0];
  if (first && isLang(first)) return [first, segs.length > 1 ? `/${segs.slice(1).join("/")}` : "/"];
  return [DEFAULT_LANG, segs.length ? `/${segs.join("/")}` : "/"];
}
export const LABEL: Record<L, string> = { uz: "Ўзбекча", uzl: "O‘zbekcha", qq: "Qaraqalpaqsha", qqc: "Қарақалпақша", ru: "Русский", en: "English" };
/** Intl locale for dates / numbers. */
export const LOCALE: Record<L, string> = { uz: "uz-Cyrl-UZ", uzl: "uz-Latn-UZ", qq: "kaa-Latn-UZ", qqc: "kaa-Cyrl-UZ", ru: "ru-RU", en: "en-GB" };
/** hreflang / <html lang> value (BCP 47). */
export const HREFLANG: Record<L, string> = { uz: "uz-Cyrl", uzl: "uz-Latn", qq: "kaa-Latn", qqc: "kaa-Cyrl", ru: "ru", en: "en" };
/** Open Graph locale. */
export const OG_LOCALE: Record<L, string> = { uz: "uz_UZ", uzl: "uz_UZ", qq: "kaa_UZ", qqc: "kaa_UZ", ru: "ru_RU", en: "en_GB" };
export const SCRIPT: Record<L, "cyrl" | "latn"> = { uz: "cyrl", uzl: "latn", qq: "latn", qqc: "cyrl", ru: "cyrl", en: "latn" };

/** Explicit fallback chain used ONLY for interface text and for taxonomy names that were never entered in a language (never for article bodies).
 *  Article bodies are never substituted silently: if the language version does not exist the visitor gets the "unavailable" page with a link to the original. */
export const UI_FALLBACK: Record<L, L[]> = { uz: ["en"], uzl: ["uz", "en"], qq: ["qqc", "uzl", "en"], qqc: ["qq", "uz", "en"], ru: ["en"], en: ["uz"] };
/** Languages whose interface text may be derived by script conversion from a sibling (labelled as such in the README; needs native review). */
export const CONVERTED_FROM: Partial<Record<L, L>> = { uzl: "uz", qqc: "qq" };

const UP = (s: string) => s.toUpperCase();
/** Uzbek Cyrillic -> Latin (2023 alphabet: oʻ, gʻ, sh, ch). Used for INTERFACE text only, never to replace article content. */
export function uzCyrToLat(src: string): string {
  const V = "аеёиоуўэюяАЕЁИОУЎЭЮЯ";
  const map: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "ʼ", ы: "i", ь: "", э: "e", ю: "yu", я: "ya", ў: "oʻ", қ: "q", ғ: "gʻ", ҳ: "h" };
  let out = "";
  const ch = Array.from(src);
  ch.forEach((c, i) => {
    const lo = c.toLowerCase(), isUp = c !== lo, prev = ch[i - 1] ?? "";
    let r: string;
    if (lo === "е") r = !prev || !/[\p{L}]/u.test(prev) || V.includes(prev) || prev === "ъ" ? "ye" : "e";
    else if (lo in map) r = map[lo];
    else return void (out += c);
    out += isUp ? (r.length > 1 && /[a-z]/.test(r[1]) && !/[A-ZА-Я]/.test(ch[i + 1] ?? "") ? r[0].toUpperCase() + r.slice(1) : UP(r)) : r;
  });
  return out;
}
const QQ_PAIRS: [string, string][] = [["sh", "ш"], ["ch", "ч"], ["ya", "я"], ["yu", "ю"], ["yo", "ё"], ["a", "а"], ["á", "ә"], ["b", "б"], ["d", "д"], ["e", "е"], ["f", "ф"], ["g", "г"], ["ǵ", "ғ"], ["h", "ҳ"], ["x", "х"], ["ı", "ы"], ["i", "и"], ["j", "ж"], ["k", "к"], ["q", "қ"], ["l", "л"], ["m", "м"], ["n", "н"], ["ń", "ң"], ["o", "о"], ["ó", "ө"], ["p", "п"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"], ["ú", "ү"], ["v", "в"], ["w", "ў"], ["y", "й"], ["z", "з"], ["c", "ц"]];
/** Karakalpak Latin -> Cyrillic (interface text only). Digraphs first; capitalisation preserved. */
export function qqLatToCyr(src: string): string {
  let out = "", i = 0; const s = src.normalize("NFC");
  while (i < s.length) {
    let hit = false;
    for (const [lat, cyr] of QQ_PAIRS) {
      const seg = s.slice(i, i + lat.length);
      if (seg.toLowerCase() === lat) { const up = seg[0] !== seg[0].toLowerCase(); out += up ? (cyr.length > 1 ? cyr : cyr.toUpperCase()) : cyr; i += lat.length; hit = true; break; }
    }
    if (!hit) { out += s[i]; i++; }
  }
  return out;
}
