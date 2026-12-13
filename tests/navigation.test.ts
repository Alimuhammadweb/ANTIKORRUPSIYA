import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { SKIP, RUN } from "./_db";
import { LANGS, T } from "../src/lib/i18n";
import { RUBRICS, SECTIONS, RUBRIC_KEYS, fullNames, fullSlugs, rubricsFirst } from "../src/lib/rubrics";
import { buildNav } from "../src/lib/nav";
import { fillMissing } from "../src/lib/nav-seed";
import { slugify } from "../src/lib/slug";

const named = (key: string, names: Record<string, string>, slugs: Record<string, string>, order = 0) => ({ key, names, slugs, order });

test("the 15 rubrics: exact count, unique keys, order as specified, names in all 6 locales with the right script", () => {
  assert.equal(RUBRICS.length, 15); assert.equal(new Set(RUBRIC_KEYS).size, 15);
  assert.deepEqual(RUBRICS.map((r) => r.names.uz), ["Коррупция", "Сиёсат", "Ҳуқуқ ва қонунчилик", "Суд-ҳуқуқ тизими", "Давлат бошқаруви", "Иқтисодиёт ва бизнес", "Жамият", "Таълим ва илм-фан", "Тиббиёт", "Қурилиш ва инфратузилма", "Экология", "Тарих ва маданият", "Маънавият ва фалсафа", "Жаҳон", "Муаллиф минбари"]);
  const cyr = /[\u0400-\u04FF]/, lat = /[A-Za-z]/;
  for (const r of [...RUBRICS, ...SECTIONS]) {
    const n = fullNames(r.names);
    for (const l of LANGS) assert.ok(n[l].trim(), `${r.key}.${l}`);
    for (const l of ["uz", "qqc", "ru"] as const) assert.ok(cyr.test(n[l]) && !lat.test(n[l]), `${r.key}.${l} should be Cyrillic: ${n[l]}`);
    for (const l of ["uzl", "qq", "en"] as const) assert.ok(lat.test(n[l]) && !cyr.test(n[l]), `${r.key}.${l} should be Latin: ${n[l]}`);
  }
});
test("slugs are plain ASCII and unique per language across rubrics and across sections", () => {
  for (const set of [RUBRICS, SECTIONS]) for (const l of LANGS) {
    const slugs = set.map((r) => fullSlugs(fullNames(r.names))[l]);
    for (const s of slugs) assert.match(s, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${l}:${s}`);
    assert.equal(new Set(slugs).size, slugs.length, `duplicate slug in ${l}`);
  }
  assert.equal(slugify("Qaraqalpaqsha ǵ ń ı"), "qaraqalpaqsha-g-n-i"); assert.equal(slugify("Қарақалпақ ә ө ү ң"), "qaraqalpaq-a-o-u-n");
});
test("fillMissing only completes missing languages, never overwrites what an editor wrote", () => {
  const out = fillMissing({ uz: "Мой текст", en: "" }, { uz: "A", uzl: "B", qq: "C", qqc: "D", ru: "E", en: "F" });
  assert.equal(out.uz, "Мой текст"); assert.equal(out.en, "F"); assert.equal(out.ru, "E"); assert.deepEqual(fillMissing(out, { uz: "x", uzl: "x", qq: "x", qqc: "x", ru: "x", en: "x" }), out);
});
test("rubricsFirst puts the 15 rubrics first in the editors' order and keeps older categories after them", () => {
  const r = rubricsFirst([{ key: "legal", order: 1 }, { key: "world", order: 114 }, { key: "corruption", order: 3 }, { key: "courts", order: 4 }]);
  assert.deepEqual(r.map((x) => x.key), ["corruption", "world", "legal", "courts"]);
});
test("buildNav: localized, no duplicate links, sections appear only when they exist, rubrics only the 15", () => {
  const cats = [...RUBRICS.map((r, i) => { const n = fullNames(r.names); return named(r.key, n, fullSlugs(n), i); }), named("legal", { uz: "Ҳуқуқий ахборот" }, { uz: "legal" }, 1)];
  const secs = SECTIONS.map((s, i) => { const n = fullNames(s.names); return named(s.key, n, fullSlugs(n), i); });
  for (const l of LANGS) {
    const nav = buildNav(l, cats, secs), all = [...nav.main, ...nav.wide, ...nav.more], hrefs = all.map((x) => x.href);
    assert.equal(new Set(hrefs).size, hrefs.length, `${l}: duplicate menu links`);
    assert.ok(hrefs.every((h) => (l === "uz" ? h === "/" || (h.startsWith("/") && !h.startsWith("/uz")) : h === `/${l}` || h.startsWith(`/${l}/`))), `${l}: Uzbek links have no prefix, every other language keeps its own`);
    assert.equal(nav.main.length, 4); assert.equal(nav.wide.length, 3); assert.equal(nav.rubrics.length, 15);
    assert.equal(nav.more.length, 7, "official + result + photo/video + announcements + projects + about + contact");
    assert.equal(nav.main[1].text, T[l].lastReports); assert.equal(nav.wide[0].text, T[l].investigationsJ);
    assert.ok(nav.rubrics.every((x) => x.text.trim() && !x.href.endsWith("/")));
  }
  const bare = buildNav("uz", [], []); assert.equal(bare.wide.length, 0); assert.equal(bare.more.length, 5, "no dead links to sections that do not exist yet");
});

// ───────── database tests (TEST_DATABASE_URL only) ─────────
type Db = typeof import("../src/lib/db")["db"];
import { fx } from "./_data";
import { sql } from "../src/lib/sql";
let db: Db, F: ReturnType<typeof fx>, Q: typeof import("../src/lib/queries"), SEED: typeof import("../src/lib/nav-seed");
const made = { articles: [] as number[], projects: [] as number[] };
const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x" }] }] };
before(async () => { if (SKIP) return; db = (await import("../src/lib/db")).db; F = fx(db); Q = await import("../src/lib/queries"); SEED = await import("../src/lib/nav-seed"); });
after(async () => {
  if (SKIP) return;
  await db.exec(sql`DELETE FROM "Article" WHERE "id" = ANY(${sql.ints(made.articles)})`); await db.exec(sql`DELETE FROM "SpecialProject" WHERE "id" = ANY(${sql.ints(made.projects)})`);
  await db.exec(sql`DELETE FROM "Category" WHERE "key" = ${`${RUN}-legacy`}`); await db.end();
});
const art = async (data: { format?: string; status?: string; publishedAt?: Date | null; sections?: number[] }, trs: { lang: "uz" | "uzl" | "qq" | "qqc" | "ru" | "en"; status?: "PUBLISHED" | "DRAFT" }[], title: string) => {
  const a = await F.article({ status: "PUBLISHED", publishedAt: new Date(Date.now() - 60_000), ...data, tr: trs.map((t) => ({ lang: t.lang, status: t.status ?? "PUBLISHED", slug: `${title}-${t.lang}-${RUN}`, title: `${title} ${t.lang} ${RUN}`, blocks: doc })) });
  for (const sid of data.sections ?? []) await db.exec(sql`INSERT INTO "_ArticleToEditorialSection" ("A", "B") VALUES (${a.id}, ${sid})`);
  made.articles.push(a.id); return a;
};
const row = <T>(q: ReturnType<typeof sql>) => db.one<T>(q);

test("seed: creates 15 rubrics + 5 sections, a second run changes nothing, legacy rows are untouched", { skip: SKIP }, async () => {
  const before = { cats: await db.count(sql`SELECT count(*) FROM "Category"`), secs: await db.count(sql`SELECT count(*) FROM "EditorialSection"`) };
  await db.exec(sql`INSERT INTO "Category" ("key", "order", "names", "slugs") VALUES ('corruption', 2, ${sql.json({ uz: "Коррупция", en: "Corruption", ru: "Коррупция" })}, ${sql.json({ uz: "korruptsiya", en: "corruption", ru: "korruptsiya" })}) ON CONFLICT ("key") DO NOTHING`);
  await db.exec(sql`INSERT INTO "Category" ("key", "order", "names", "slugs") VALUES (${`${RUN}-legacy`}, 1, ${sql.json({ uz: "Эски" })}, ${sql.json({ uz: `${RUN}-eski` })})`);
  const r1 = await SEED.seedNavigation(db), r2 = await SEED.seedNavigation(db);
  assert.deepEqual([r2.categoriesCreated, r2.categoriesUpdated, r2.sectionsCreated, r2.sectionsUpdated], [[], [], [], []], "second run is a no-op");
  for (const k of RUBRIC_KEYS) assert.equal(await db.count(sql`SELECT count(*) FROM "Category" WHERE "key" = ${k}`), 1, k);
  for (const s of SECTIONS) assert.equal(await db.count(sql`SELECT count(*) FROM "EditorialSection" WHERE "key" = ${s.key}`), 1, s.key);
  const corr = await row<{ names: unknown; slugs: unknown }>(sql`SELECT * FROM "Category" WHERE "key" = 'corruption'`), n = corr.names as Record<string, string>, sl = corr.slugs as Record<string, string>;
  assert.equal(n.uz, "Коррупция"); assert.equal(n.en, "Corruption", "existing English name kept"); assert.equal(n.qq, "Korrupciya"); assert.equal(n.uzl, "Korruptsiya", "Latin derived by script conversion (ц -> ts)"); assert.equal(sl.en, "corruption");
  const legacy = await row<{ active: boolean; names: unknown }>(sql`SELECT * FROM "Category" WHERE "key" = ${`${RUN}-legacy`}`); assert.equal(legacy.active, true); assert.deepEqual(legacy.names, { uz: "Эски" });
  assert.ok(await db.count(sql`SELECT count(*) FROM "Category"`) >= before.cats + 1, "nothing was deleted (other test files share this database, so no exact count is asserted)"); void r1; void before.secs;
});
test("sections resolve by their own slug in all six languages", { skip: SKIP }, async () => {
  await SEED.seedNavigation(db);
  for (const l of LANGS) { const s = await row<{ key: string; slugs: unknown }>(sql`SELECT * FROM "EditorialSection" WHERE "key" = 'factcheck'`); const found = await Q.findSection(l, Q.slugOf(s, l)); assert.equal(found?.key, "factcheck", l); }
  assert.equal(await Q.findSection("uz", "no-such-section"), null);
});
test("section listing: tagged articles + (investigation) every INVESTIGATION-format article, only published language versions", { skip: SKIP }, async () => {
  await SEED.seedNavigation(db);
  const inv = await row<{ id: number; key: string }>(sql`SELECT * FROM "EditorialSection" WHERE "key" = 'investigation'`), fc = await row<{ id: number; key: string }>(sql`SELECT * FROM "EditorialSection" WHERE "key" = 'factcheck'`);
  const a = await art({ format: "INVESTIGATION" }, [{ lang: "uz" }], `inv${RUN}`), b = await art({ sections: [inv.id, fc.id] }, [{ lang: "uz" }, { lang: "ru", status: "DRAFT" }], `tag${RUN}`);
  const ids = async (lang: "uz" | "ru", s: typeof inv) => (await Q.listArticles(lang, Q.sectionWhere(s), { page: 1, take: 100 })).items.map((x) => x.id);
  const uz = await ids("uz", inv); assert.ok(uz.includes(a.id) && uz.includes(b.id));
  const fcIds = await ids("uz", fc); assert.ok(fcIds.includes(b.id) && !fcIds.includes(a.id), "fact-check does not collect investigations");
  const ru = (await Q.listArticles("ru", Q.sectionWhere(inv), { page: 1, take: 100 })).items.find((x) => x.id === b.id);
  assert.equal(ru?.translations[0].lang, "uz", "unpublished ru draft is never shown; explicit fallback to the Uzbek original");
});
test("an article whose only version is a DRAFT language version is not public", { skip: SKIP }, async () => {
  const a = await art({}, [{ lang: "qq", status: "DRAFT" }], `draftonly${RUN}`);
  assert.equal((await Q.byIds("qq", [a.id])).length, 0);
});
test("special projects: visibility, per-language versions, ordered articles, language fallback", { skip: SKIP }, async () => {
  const now = new Date(Date.now() - 1000);
  const proj = async (key: string, status: string, publishedAt: Date | null, trs: [string, string, string][]) => { const p = await db.one<{ id: number }>(sql`INSERT INTO "SpecialProject" ("key", "status", "publishedAt") VALUES (${key}, ${status}, ${publishedAt}) RETURNING "id"`); for (const [lang, slug, title] of trs) await db.exec(sql`INSERT INTO "SpecialProjectTranslation" ("projectId", "lang", "slug", "title") VALUES (${p.id}, ${lang}, ${slug}, ${title})`); return p; };
  const p = await proj(`${RUN}-p`, "PUBLISHED", now, [["uz", `${RUN}-loyiha`, "Лойиҳа"], ["uzl", `${RUN}-loyiha-lot`, "Loyiha"]]);
  const hidden = await proj(`${RUN}-h`, "DRAFT", null, [["uz", `${RUN}-yashirin`, "Яширин"]]);
  made.projects.push(p.id, hidden.id);
  const a1 = await art({}, [{ lang: "uz" }, { lang: "uzl" }], `p2${RUN}`), a2 = await art({}, [{ lang: "uz" }], `p1${RUN}`), a3 = await art({ status: "DRAFT", publishedAt: null }, [{ lang: "uz" }], `p3${RUN}`);
  for (const [a, pos] of [[a1, 2], [a2, 1], [a3, 0]] as const) await db.exec(sql`INSERT INTO "ArticleProject" ("articleId", "projectId", "position") VALUES (${a.id}, ${p.id}, ${pos})`);
  assert.equal(await Q.findProject("uz", `${RUN}-yashirin`), null, "draft project is not public");
  const own = await Q.findProject("uzl", `${RUN}-loyiha-lot`); assert.equal(own?.exact, true); assert.equal(own?.tr.title, "Loyiha");
  const fb = await Q.findProject("ru", `${RUN}-loyiha`); assert.equal(fb?.exact, false, "no ru version: shown as the Uzbek version, flagged"); assert.equal(fb?.tr.lang, "uz");
  const r = await Q.projectArticles("uz", p.id, 1); assert.deepEqual(r.items.map((x) => x.id), [a2.id, a1.id], "editor order, unpublished article excluded");
  assert.equal(Q.pickProjectTr([{ lang: "uz" }, { lang: "en" }], "ru")?.lang, "uz");
});
