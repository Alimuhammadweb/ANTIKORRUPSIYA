import { T, loc, type L } from "./i18n";
import { HIDDEN_FROM_MENU, MAIN_MENU_SECTIONS, RUBRIC_KEYS, SECTION_KEYS, rubricsFirst } from "./rubrics";
import { slugOf } from "./queries";
import { hp } from "@/lib/locales";

export type Lk = { href: string; text: string; key?: string };
type Named = { key: string; names: unknown; slugs: unknown; order: number };
/** Everything the header, the mobile drawer and the footer render, built from one place so the three can never disagree. */
export type NavModel = { home: string; main: Lk[]; /** shown on wide screens only; on narrower screens they move into "More" */ wide: Lk[]; rubrics: Lk[]; more: Lk[]; allRubrics: string };
export function buildNav(lang: L, cats: Named[], sections: Named[]): NavModel {
  const t = T[lang], home = hp(lang), byKey = new Map(sections.map((s) => [s.key, s]));
  const sec = (k: string, text: string): Lk => { const s = byKey.get(k); return { key: k, text, href: hp(lang, `/section/${s ? slugOf(s, lang) : k}`) }; };
  const labels: Record<string, string> = { investigation: t.investigationsJ, appeals: t.appeals, factcheck: t.factcheck, official: t.officialRelations, result: t.resultsDone };
  const present = (k: string) => byKey.has(k); // a section appears in the menu only when it exists in the database (seed not yet run = no dead links)
  const wide = MAIN_MENU_SECTIONS.filter(present).map((k) => sec(k, labels[k]));
  const rub = rubricsFirst(cats.filter((c) => RUBRIC_KEYS.includes(c.key))).map((c) => ({ key: c.key, text: loc(c.names, lang), href: hp(lang, `/category/${slugOf(c, lang)}`) }));
  const extra = SECTION_KEYS.filter((k) => !(MAIN_MENU_SECTIONS as readonly string[]).includes(k) && !HIDDEN_FROM_MENU.includes(k) && present(k)).map((k) => sec(k, labels[k]));
  return {
    home, wide, rubrics: rub, allRubrics: hp(lang, `/categories`),
    main: [{ href: home, text: t.home, key: "home" }, { href: hp(lang, `/latest`), text: t.lastReports, key: "latest" }, { href: hp(lang, `/popular`), text: t.mostRead, key: "popular" }, { href: hp(lang, `/trending`), text: t.trendingTopics, key: "trending" }],
    more: [...extra, { key: "photo", text: t.photoVideo, href: hp(lang, `/photo-video`) }, { key: "announcements", text: t.announcements, href: hp(lang, `/announcements`) }, { key: "projects", text: t.specialProjects, href: hp(lang, `/projects`) }, { key: "about", text: t.aboutUs, href: hp(lang, `/about`) }, { key: "contact", text: t.contact, href: hp(lang, `/contact`) }],
  };
}
