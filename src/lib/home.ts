import { db, sql, type Sql } from "./db";
import type { HomeKind } from "./types";
import { byIds, listArticles, popular, F, ALL, type Item } from "./queries";
import type { L } from "./i18n";

export const DEFAULT_SECTIONS: { kind: HomeKind; count: number }[] = [
  { kind: "HERO", count: 1 }, { kind: "SECONDARY", count: 4 }, { kind: "LATEST", count: 8 }, { kind: "POPULAR", count: 5 }, { kind: "TRENDING", count: 5 },
  { kind: "INVESTIGATIONS", count: 3 }, { kind: "MEDIA", count: 4 }, { kind: "ANNOUNCEMENTS", count: 4 },
];
const FORMAT: Partial<Record<HomeKind, Sql>> = {
  INVESTIGATIONS: F.format("INVESTIGATION"), MEDIA: F.formats(["VIDEO", "INTERVIEW"]), ANNOUNCEMENTS: F.format("ANNOUNCEMENT"), TRENDING: F.trending,
};
export type HomeBlock = { id: number; kind: HomeKind; categoryId: number | null; category: { id: number; key: string; names: unknown; slugs: unknown } | null; items: Item[] };

async function auto(kind: HomeKind, categoryId: number | null, lang: L, count: number, exclude: number[]): Promise<Item[]> {
  if (kind === "POPULAR") { // this week's most read first; a short list is completed from the all-time most read
    const fresh = (items: Item[], skip: number[]) => items.filter((a) => !skip.includes(a.id));
    const recent = fresh((await popular(lang, 7, 1, count + exclude.length)).items, exclude).slice(0, count);
    const ever = recent.length < count ? fresh((await popular(lang, 0, 1, count * 2 + exclude.length)).items, [...exclude, ...recent.map((a) => a.id)]) : [];
    const items = [...recent, ...ever].slice(0, count); return items.length ? items : (await popular(lang, 0, 1, count)).items;
  }
  const extra = sql.and([FORMAT[kind] ?? ALL, kind === "CATEGORY" && categoryId ? F.category(categoryId) : null, kind === "HERO" ? F.hasCover : null, exclude.length ? F.notIds(exclude) : null]);
  const sort = kind === "TRENDING" ? "trending" : "new";
  const r = await listArticles(lang, extra, { page: 1, sort, take: count });
  return r.items;
}
/** Builds the public homepage entirely from the admin configuration and the database. Nothing is hardcoded. */
export async function loadHome(lang: L, o: { defaults?: boolean } = {}): Promise<HomeBlock[]> {
  type Row = { id: number; kind: HomeKind; categoryId: number | null; enabled: boolean; sortOrder: number; count: number; manual: boolean };
  const rows = await db.rows<Row & { cid: number | null; ckey: string | null; cnames: unknown; cslugs: unknown; cactive: boolean | null }>(sql`
    SELECT s.*, c."id" AS cid, c."key" AS ckey, c."names" AS cnames, c."slugs" AS cslugs, c."active" AS cactive
    FROM "HomeSection" s LEFT JOIN "Category" c ON c."id" = s."categoryId" WHERE s."enabled" ORDER BY s."sortOrder" ASC, s."id" ASC`);
  const picks = rows.length ? await db.rows<{ sectionId: number; articleId: number }>(sql`SELECT "sectionId", "articleId" FROM "HomePick" WHERE "sectionId" = ANY(${sql.ints(rows.map((r) => r.id))}) ORDER BY "position" ASC, "id" ASC`) : [];
  const configured = rows.map((r) => ({ ...r, category: r.cid ? { id: r.cid, key: r.ckey!, names: r.cnames, slugs: r.cslugs, active: !!r.cactive } : null, picks: picks.filter((p) => p.sectionId === r.id) }));
  // A database whose "HomeSection" table has no rows AT ALL (never configured, or created fresh by a repair migration) must not give an empty homepage:
  // the standard blocks are used in memory (negative ids, nothing is written). A table where the editors switched every block off is left as configured.
  const hasAnyRow = configured.length > 0 || (await db.count(sql`SELECT count(*) FROM "HomeSection"`)) > 0;
  const sections = hasAnyRow && !o.defaults ? configured
    : DEFAULT_SECTIONS.map((d, i) => ({ id: -(i + 1), kind: d.kind, categoryId: null, enabled: true, sortOrder: i, count: d.count, manual: false, category: null, picks: [] as { sectionId: number; articleId: number }[] }));
  const used: number[] = [], out: HomeBlock[] = [];
  for (const s of sections) {
    if (s.kind === "CATEGORY" && !s.category?.active) continue;
    const count = Math.max(1, Math.min(s.count, 24));
    let items: Item[] = s.manual && s.picks.length ? (await byIds(lang, s.picks.map((p) => p.articleId))).slice(0, count) : [];
    if (!items.length) items = await auto(s.kind, s.categoryId, lang, count, s.kind === "HERO" ? [] : used);
    if (s.kind === "HERO" && !items.length) items = await auto("HERO", null, lang, count, []).catch(() => []);
    // These two are homepage columns of their own: show their newest story even if it already appears at the top of the page.
    if ((s.kind === "INVESTIGATIONS" || s.kind === "ANNOUNCEMENTS") && !items.length) items = await auto(s.kind, s.categoryId, lang, count, []);
    if (s.kind === "HERO" || s.kind === "SECONDARY") used.push(...items.map((a) => a.id));
    out.push({ id: s.id, kind: s.kind, categoryId: s.categoryId, category: s.category, items });
  }
  return out;
}
