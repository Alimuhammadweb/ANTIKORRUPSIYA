import { LANGS, type L } from "./locales";
import { qqLatToCyr, uzCyrToLat } from "./locales";
import { slugify } from "./slug";

type Names = { uz: string; ru: string; en: string; qq: string };
/** Complete set of names for all six locales. uzl and qqc are script conversions of uz / qq (editors can overwrite them in the admin panel). */
export const fullNames = (n: Names): Record<L, string> => ({ uz: n.uz, uzl: uzCyrToLat(n.uz), qq: n.qq, qqc: qqLatToCyr(n.qq), ru: n.ru, en: n.en });
/** URL slugs per locale (ASCII). Cyrillic locales are transliterated, so every locale has its own stable, readable slug. */
export const fullSlugs = (n: Record<L, string>): Record<L, string> => Object.fromEntries(LANGS.map((l) => [l, slugify(n[l])])) as Record<L, string>;

/** The 15 official rubrics (topic categories) in the order the editorial office specified. `corruption` and `politics` already exist in the database and are reused, never duplicated. */
export const RUBRICS: { key: string; names: Names }[] = [
  { key: "corruption", names: { uz: "Коррупция", ru: "Коррупция", en: "Corruption", qq: "Korrupciya" } },
  { key: "politics", names: { uz: "Сиёсат", ru: "Политика", en: "Politics", qq: "Siyasat" } },
  { key: "law", names: { uz: "Ҳуқуқ ва қонунчилик", ru: "Право и законодательство", en: "Law and legislation", qq: "Huqıq hám nızamshılıq" } },
  { key: "judiciary", names: { uz: "Суд-ҳуқуқ тизими", ru: "Судебно-правовая система", en: "Judicial and legal system", qq: "Sud-huqıq sisteması" } },
  { key: "governance", names: { uz: "Давлат бошқаруви", ru: "Государственное управление", en: "Public administration", qq: "Mámleketlik basqarıw" } },
  { key: "economy", names: { uz: "Иқтисодиёт ва бизнес", ru: "Экономика и бизнес", en: "Economy and business", qq: "Ekonomika hám biznes" } },
  { key: "society", names: { uz: "Жамият", ru: "Общество", en: "Society", qq: "Jámiyet" } },
  { key: "education", names: { uz: "Таълим ва илм-фан", ru: "Образование и наука", en: "Education and science", qq: "Bilimlendiriw hám ilim-pán" } },
  { key: "medicine", names: { uz: "Тиббиёт", ru: "Медицина", en: "Medicine", qq: "Medicina" } },
  { key: "construction", names: { uz: "Қурилиш ва инфратузилма", ru: "Строительство и инфраструктура", en: "Construction and infrastructure", qq: "Qurılıs hám infrastruktura" } },
  { key: "ecology", names: { uz: "Экология", ru: "Экология", en: "Ecology", qq: "Ekologiya" } },
  { key: "culture", names: { uz: "Тарих ва маданият", ru: "История и культура", en: "History and culture", qq: "Tariyx hám mádeniyat" } },
  { key: "spirituality", names: { uz: "Маънавият ва фалсафа", ru: "Духовность и философия", en: "Spirituality and philosophy", qq: "Mánawiyat hám filosofiya" } },
  { key: "world", names: { uz: "Жаҳон", ru: "Мир", en: "World", qq: "Álem" } },
  { key: "authors", names: { uz: "Муаллиф минбари", ru: "Авторская трибуна", en: "Author's tribune", qq: "Avtor minberi" } },
];
export const RUBRIC_KEYS: string[] = RUBRICS.map((r) => r.key);

/** Editorial sections: kinds of editorial output, not topics. Articles can belong to several; `investigation` also collects every article whose format is INVESTIGATION. */
export const SECTIONS: { key: string; names: Names }[] = [
  { key: "investigation", names: { uz: "Журналистик суриштирув", ru: "Журналистское расследование", en: "Journalistic investigation", qq: "Jurnalistlik sorastırıw" } },
  { key: "appeals", names: { uz: "Халқ мурожаатлари", ru: "Обращения граждан", en: "Public appeals", qq: "Xalıq murajaatları" } },
  { key: "factcheck", names: { uz: "Фактчек", ru: "Фактчек", en: "Fact-check", qq: "Faktchek" } },
  { key: "official", names: { uz: "Расмий муносабатлар", ru: "Официальные отношения", en: "Official relations", qq: "Rásmiy qatnaslar" } },
  { key: "result", names: { uz: "Натижа бор!", ru: "Есть результат!", en: "Results delivered!", qq: "Nátiyje bar!" } },
  // manageable in the admin panel; not listed in the public menu because the same name is already one of the 15 rubrics
  { key: "author", names: { uz: "Муаллиф минбари", ru: "Авторская трибуна", en: "Author's tribune", qq: "Avtor minberi" } },
];
/** Sections that are managed and can label articles, but are not menu entries. */
export const HIDDEN_FROM_MENU = ["author"];
export const SECTION_KEYS: string[] = SECTIONS.map((s) => s.key);
/** Sections shown in the main menu; the others live under "More". */
export const MAIN_MENU_SECTIONS = ["investigation", "appeals", "factcheck"] as const;

/** Order: the 15 rubrics first (in the editors' order), then any other active category (older ones are kept). */
export function rubricsFirst<T extends { key: string; order: number }>(cats: T[]): T[] {
  const rank = (k: string) => { const i = RUBRIC_KEYS.indexOf(k); return i < 0 ? RUBRIC_KEYS.length : i; };
  return cats.slice().sort((a, b) => rank(a.key) - rank(b.key) || a.order - b.order);
}
