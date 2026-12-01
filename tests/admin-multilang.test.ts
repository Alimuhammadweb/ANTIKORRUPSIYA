import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { SKIP, RUN } from "./_db";
import { LANGS } from "../src/lib/locales";
import { readAllLocales, buildAllSlugs } from "../src/lib/taxonomy";
import { trMatrix, resolveTrStatus } from "../src/lib/translations";

// Admin: multilingual articles, translation groups and statuses, editorial sections, special projects, permissions. Runs against TEST_DATABASE_URL only.
type Db = typeof import("../src/lib/db")["db"];
let db: Db, S: typeof import("../src/lib/article-save"), T: typeof import("../src/lib/translations"), SEC: typeof import("../src/lib/sections-admin"), P: typeof import("../src/lib/projects-admin"), Q: typeof import("../src/lib/queries");
type U = { id: number; role: "JOURNALIST" | "EDITOR" | "ADMIN" | "SUPER_ADMIN"; canPublish: boolean };
const users: Record<string, U> = {};
const mkDoc = (text: string) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const form = (o: Record<string, string>, text = "Body") => { const f = new FormData(); f.set("doc", mkDoc(text)); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const fd = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const idOf = (to: string) => Number(/articles\/(\d+)/.exec(to)?.[1]);
const mine = (s: string) => `${s} ${RUN}`;
/** Which language version a visitor in `lang` is shown for this article (listings fall back to the Uzbek original when that language has no PUBLISHED version). */
const shownLang = async (lang: "uz" | "en" | "ru" | "qq", id: number) => (await Q.byIds(lang, [id]))[0]?.translations[0]?.lang ?? null;
const made = { articles: [] as number[], sections: [] as number[], projects: [] as number[] };
const art = async (lang: "uz" | "uzl" | "qq" | "qqc" | "ru" | "en", title: string, extra: Record<string, unknown> = {}, trStatus: "DRAFT" | "PUBLISHED" = "DRAFT") => {
  const a = await db.article.create({ data: { status: "DRAFT", authorId: users.E.id, ...extra, translations: { create: [{ lang, slug: `${title.replace(/\W+/g, "-").toLowerCase()}-${RUN}`, title: mine(title), blocks: JSON.parse(mkDoc("text")), status: trStatus }] } } as never });
  made.articles.push(a.id); return a;
};

before(async () => {
  if (SKIP) return;
  db = (await import("../src/lib/db")).db; S = await import("../src/lib/article-save"); T = await import("../src/lib/translations"); SEC = await import("../src/lib/sections-admin"); P = await import("../src/lib/projects-admin"); Q = await import("../src/lib/queries");
  for (const [k, role, canPublish] of [["J", "JOURNALIST", false], ["E", "EDITOR", false], ["A", "ADMIN", false]] as const) { const u = await db.user.create({ data: { email: `${RUN}-${k}@adm.local`, name: `${RUN} ${k}`, passwordHash: "x", role, canPublish } }); users[k] = { id: u.id, role, canPublish }; }
});
after(async () => {
  if (SKIP) return;
  const ids = [...new Set([...made.articles, ...(await db.article.findMany({ where: { OR: [{ authorId: { in: Object.values(users).map((u) => u.id) } }, { translations: { some: { title: { contains: RUN } } } }] }, select: { id: true } })).map((a) => a.id)])];
  await db.activity.deleteMany({ where: { OR: [{ articleId: { in: ids } }, { userId: { in: Object.values(users).map((u) => u.id) } }] } });
  await db.article.deleteMany({ where: { id: { in: ids } } }); await db.editorialSection.deleteMany({ where: { OR: [{ id: { in: made.sections } }, { key: { contains: RUN.toLowerCase() } }] } });
  await db.specialProject.deleteMany({ where: { OR: [{ id: { in: made.projects } }, { key: { contains: RUN.toLowerCase() } }] } });
  await db.platformSetting.deleteMany({ where: { key: { in: (await db.platformSetting.findMany({ where: { key: { startsWith: "article-form:" } } })).filter((r) => Object.values(users).some((u) => r.key.startsWith(`article-form:${u.id}:`))).map((r) => r.key) } } });
  await db.user.deleteMany({ where: { id: { in: Object.values(users).map((u) => u.id) } } }); await db.$disconnect();
});

// ---------- pure ----------
test("translation matrix: a language without a version is NONE, never 'ready'", () => {
  const m = trMatrix([{ lang: "uz", status: "PUBLISHED" }, { lang: "qq", status: "DRAFT" }, { lang: "en", status: "bogus" }]);
  assert.deepEqual(m, { uz: "PUBLISHED", uzl: "NONE", qq: "DRAFT", qqc: "NONE", ru: "NONE", en: "NONE" });
});
test("version status rules: publish needs publish rights, archive needs archive rights, default is DRAFT", () => {
  const J = { id: 1, role: "JOURNALIST" as const }, E = { id: 2, role: "EDITOR" as const };
  assert.deepEqual(resolveTrStatus(J, { requested: "", current: null, goStatus: null }), { ok: true, status: "DRAFT" });
  assert.deepEqual(resolveTrStatus(J, { requested: "REVIEW", current: null, goStatus: null }), { ok: true, status: "REVIEW" });
  assert.equal(resolveTrStatus(J, { requested: "PUBLISHED", current: null, goStatus: null }).ok, false);
  assert.equal(resolveTrStatus(J, { requested: "ARCHIVED", current: null, goStatus: null }).ok, false);
  assert.deepEqual(resolveTrStatus(E, { requested: "PUBLISHED", current: "DRAFT", goStatus: null }), { ok: true, status: "PUBLISHED" });
  assert.deepEqual(resolveTrStatus(J, { requested: "", current: "REVIEW", goStatus: "PENDING" }), { ok: true, status: "REVIEW" });
});
test("six-language taxonomy fields keep stored values and fall back to the Uzbek slug", () => {
  const f = fd({ name_uz: "Жамият", name_qq: "Jámiyet", slug_uz: "", slug_qq: "" });
  const names = readAllLocales(f, "name", { en: "Society", ru: "Общество" });
  assert.deepEqual(names, { uz: "Жамият", qq: "Jámiyet", en: "Society", ru: "Общество" });
  const slugs = buildAllSlugs(f, names, { ru: "obshchestvo" })!;
  assert.equal(slugs.uz, "jamiyat"); assert.equal(slugs.qq, "jamiyet"); assert.equal(slugs.ru, "obshchestvo"); assert.equal(slugs.uzl, "jamiyat");
  assert.equal(buildAllSlugs(fd({ name_uz: "", slug_uz: "" }), {}, {}), null);
});

// ---------- articles in six languages ----------
test("an article can be created in each of the six languages; the stored language is the chosen one and the version starts as a draft", { skip: SKIP }, async () => {
  for (const lang of LANGS) {
    const o = await S.saveArticleCore(users.E, form({ articleId: "0", lang, title: mine(`create-${lang}`), formKey: crypto.randomUUID(), intent: "save" })), id = idOf(o.to);
    assert.equal(o.kind, "ok", `${lang}: ${o.code}`); made.articles.push(id);
    const trs = await db.translation.findMany({ where: { articleId: id } });
    assert.deepEqual(trs.map((x) => [x.lang, x.status]), [[lang, "DRAFT"]], lang);
  }
});
test("adding versions to an existing article: independent texts, per-language slug uniqueness, editing one language never changes another", { skip: SKIP }, async () => {
  const o = await S.saveArticleCore(users.E, form({ articleId: "0", lang: "uz", title: mine("group"), slug: `grp-${RUN}`, formKey: crypto.randomUUID() }, "Узбекча матн")), id = idOf(o.to); made.articles.push(id);
  for (const lang of ["uzl", "qq", "qqc", "ru", "en"]) { const r = await S.saveArticleCore(users.E, form({ articleId: String(id), lang, title: mine(`group-${lang}`), slug: `grp-${RUN}` }, `text ${lang}`)); assert.equal(r.kind, "ok", `${lang}:${r.code}`); }
  const trs = await db.translation.findMany({ where: { articleId: id } });
  assert.equal(trs.length, 6); assert.ok(trs.every((x) => x.slug === `grp-${RUN}`), "the same slug may exist once per language");
  const before = await db.translation.findUnique({ where: { articleId_lang: { articleId: id, lang: "uz" } } });
  await S.saveArticleCore(users.E, form({ articleId: String(id), lang: "qq", title: mine("group-qq EDITED") }, "changed Karakalpak text"));
  const after = await db.translation.findUnique({ where: { articleId_lang: { articleId: id, lang: "uz" } } }), qq = await db.translation.findUnique({ where: { articleId_lang: { articleId: id, lang: "qq" } } });
  assert.deepEqual([after!.title, after!.blocks, after!.status], [before!.title, before!.blocks, before!.status], "Uzbek version untouched");
  assert.ok(qq!.title.includes("EDITED"));
  // same slug in the SAME language on another article is made unique
  const o2 = await S.saveArticleCore(users.E, form({ articleId: "0", lang: "uz", title: mine("other"), slug: `grp-${RUN}`, formKey: crypto.randomUUID() })); made.articles.push(idOf(o2.to));
  const s2 = await db.translation.findFirst({ where: { articleId: idOf(o2.to), lang: "uz" } }); assert.notEqual(s2!.slug, `grp-${RUN}`);
});
test("version statuses: set per language, journalists cannot publish a version, an empty version is never ready, other languages stay as they are", { skip: SKIP }, async () => {
  const a = await art("uz", "status-a", { status: "PUBLISHED", publishedAt: new Date(Date.now() - 1000), authorId: users.J.id }, "PUBLISHED");
  await db.translation.create({ data: { articleId: a.id, lang: "en", slug: `st-en-${RUN}`, title: mine("status-en"), blocks: JSON.parse(mkDoc("english")), status: "DRAFT" } });
  await db.translation.create({ data: { articleId: a.id, lang: "ru", slug: `st-ru-${RUN}`, title: "", blocks: {}, status: "DRAFT" } });
  const set = (u: U, lang: string, to: string) => T.setTranslationStatusCore(u, fd({ articleId: a.id, lang, to }));
  assert.equal(await shownLang("en", a.id), "uz", "a draft English version is not shown: the Uzbek original is");
  assert.equal((await set(users.E, "en", "PUBLISHED")).kind, "ok"); assert.equal(await shownLang("en", a.id), "en", "published version is public");
  assert.equal((await set(users.E, "ru", "PUBLISHED")).code, "need_translation"); assert.equal((await set(users.E, "ru", "REVIEW")).code, "need_translation");
  assert.equal(await shownLang("ru", a.id), "uz");
  assert.equal((await set(users.E, "en", "ARCHIVED")).kind, "ok"); assert.equal(await shownLang("en", a.id), "uz", "archived version is not public");
  assert.equal((await set(users.E, "en", "REVIEW")).kind, "ok");
  assert.equal((await db.translation.findUniqueOrThrow({ where: { articleId_lang: { articleId: a.id, lang: "uz" } } })).status, "PUBLISHED", "the Uzbek version is untouched by changes to English");
  assert.equal((await set(users.J, "en", "PUBLISHED")).code, "forbidden", "journalist cannot touch a live article's versions");
  const d = await art("uz", "status-j", { authorId: users.J.id }); await db.translation.create({ data: { articleId: d.id, lang: "qq", slug: `sj-${RUN}`, title: mine("sj"), blocks: JSON.parse(mkDoc("x")), status: "DRAFT" } });
  assert.equal((await T.setTranslationStatusCore(users.J, fd({ articleId: d.id, lang: "qq", to: "PUBLISHED" }))).code, "forbidden", "own draft, but no publish right");
  assert.equal((await T.setTranslationStatusCore(users.J, fd({ articleId: d.id, lang: "qq", to: "REVIEW" }))).kind, "ok");
  assert.equal((await set(users.E, "zz", "DRAFT")).code, "invalid"); assert.equal((await set(users.E, "en", "NOPE")).code, "invalid"); assert.equal((await set(users.E, "qqc", "DRAFT")).code, "not_found");
});
test("publishing the article publishes its original-language version only; the other versions keep their own status", { skip: SKIP }, async () => {
  const a = await art("uz", "pub-orig"); await db.translation.create({ data: { articleId: a.id, lang: "en", slug: `po-en-${RUN}`, title: mine("pub-orig-en"), blocks: JSON.parse(mkDoc("e")), status: "DRAFT" } });
  const r = await S.changeStatusCore(users.E, fd({ articleId: a.id, to: "PUBLISHED" })); assert.equal(r.kind, "ok", r.code);
  const m = trMatrix(await db.translation.findMany({ where: { articleId: a.id } }));
  assert.equal(m.uz, "PUBLISHED"); assert.equal(m.en, "DRAFT", "English is not ready, so it is not shown as published");
  assert.equal(await shownLang("uz", a.id), "uz"); assert.equal(await shownLang("en", a.id), "uz", "unfinished English is not shown");
});
test("the Publish button publishes the version being saved, a journalist's button submits it for review", { skip: SKIP }, async () => {
  const o = await S.saveArticleCore(users.E, form({ articleId: "0", lang: "ru", title: mine("ru-pub"), formKey: crypto.randomUUID(), intent: "publish" })); assert.equal(o.kind, "ok", o.code);
  const tr = await db.translation.findFirstOrThrow({ where: { title: mine("ru-pub") } }); made.articles.push(tr.articleId); assert.equal(tr.status, "PUBLISHED"); assert.equal((await db.article.findUniqueOrThrow({ where: { id: tr.articleId } })).status, "PUBLISHED");
  const j = await S.saveArticleCore(users.J, form({ articleId: "0", lang: "en", title: mine("en-rev"), formKey: crypto.randomUUID(), intent: "publish" })); assert.equal(j.kind, "ok", j.code);
  const t = await db.translation.findFirstOrThrow({ where: { title: mine("en-rev") } }); made.articles.push(t.articleId); assert.equal(t.status, "REVIEW"); assert.equal((await db.article.findUniqueOrThrow({ where: { id: t.articleId } })).status, "PENDING");
  const bad = await S.saveArticleCore(users.J, form({ articleId: "0", lang: "en", title: mine("en-bad"), formKey: crypto.randomUUID(), trStatus: "PUBLISHED", intent: "save" })); assert.equal(bad.code, "forbidden");
});

// ---------- translation groups ----------
test("linking: a separate one-version article joins the group, the source is archived (never deleted), unlink reverses it; only editors may do it", { skip: SKIP }, async () => {
  const a = await art("uz", "link-a"), b = await art("ru", "link-b", { status: "PUBLISHED", publishedAt: new Date(Date.now() - 1000) }, "PUBLISHED");
  const link = (u: U, id: number, src: number) => T.linkTranslationCore(u, fd({ articleId: id, sourceId: src }));
  assert.equal((await link(users.J, a.id, b.id)).code, "forbidden"); assert.equal((await link(users.E, a.id, a.id)).code, "invalid");
  const r = await link(users.E, a.id, b.id); assert.equal(r.kind, "ok", r.code);
  assert.deepEqual((await db.translation.findMany({ where: { articleId: a.id }, orderBy: { lang: "asc" } })).map((x) => x.lang).sort(), ["ru", "uz"]);
  const src = await db.article.findUnique({ where: { id: b.id } }); assert.ok(src, "source article still exists"); assert.equal(src!.status, "ARCHIVED");
  const c = await art("ru", "link-c"); assert.equal((await link(users.E, a.id, c.id)).code, "link_lang_taken");
  const multi = await art("en", "link-d"); await db.translation.create({ data: { articleId: multi.id, lang: "qq", slug: `ld-${RUN}`, title: mine("ld"), blocks: {} } }); assert.equal((await link(users.E, a.id, multi.id)).code, "link_not_single");
  const un = (u: U, id: number, lang: string) => T.unlinkTranslationCore(u, fd({ articleId: id, lang })); assert.equal((await un(users.J, a.id, "ru")).code, "forbidden");
  const u1 = await un(users.E, a.id, "ru"); assert.equal(u1.kind, "ok", u1.code); const nid = idOf(u1.to); made.articles.push(nid);
  assert.equal((await db.translation.findMany({ where: { articleId: a.id } })).length, 1); assert.equal((await db.translation.findMany({ where: { articleId: nid } }))[0].lang, "ru");
  assert.equal((await un(users.E, a.id, "uz")).code, "unlink_last", "the last version cannot be split off");
});

// ---------- editorial sections ----------
test("editorial sections: full CRUD, slug uniqueness, labels on articles, deleting a section never deletes articles; only admins manage", { skip: SKIP }, async () => {
  const key = `sec-${RUN}`.toLowerCase(), mk = (o: Record<string, string | number>) => fd({ id: 0, key, name_uz: `Бўлим ${RUN}`, name_qq: `Bólim ${RUN}`, name_en: `Section ${RUN}`, order: 3, active: "on", ...o });
  assert.equal((await SEC.saveSectionCore(users.E, mk({}))).code, "forbidden"); assert.equal((await SEC.saveSectionCore(users.J, mk({}))).code, "forbidden");
  assert.equal((await SEC.saveSectionCore(users.A, mk({ name_uz: "" }))).code, "names_required");
  const r = await SEC.saveSectionCore(users.A, mk({})); assert.equal(r.kind, "ok", r.code);
  const s = await db.editorialSection.findUniqueOrThrow({ where: { key } }); made.sections.push(s.id);
  assert.deepEqual(Object.keys(s.names as object).sort(), ["en", "qq", "uz"]); assert.equal((s.slugs as Record<string, string>).qq, `bolim-${RUN}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
  assert.equal((await SEC.saveSectionCore(users.A, mk({}))).code, "slug_taken", "same key again");
  assert.equal((await SEC.saveSectionCore(users.A, mk({ key: `other-${RUN}`.toLowerCase() }))).code, "slug_taken", "same slug in the same language");
  const up = await SEC.saveSectionCore(users.A, mk({ id: s.id, name_ru: "Раздел", active: "" })); assert.equal(up.kind, "ok");
  const s2 = await db.editorialSection.findUniqueOrThrow({ where: { id: s.id } }); assert.equal(s2.active, false); assert.equal((s2.names as Record<string, string>).ru, "Раздел");
  // label an article with it through the article form; a legacy form without the marker leaves labels alone
  const a = await art("uz", "sec-art"); const save = (extra: Record<string, string>) => S.saveArticleCore(users.E, form({ articleId: String(a.id), lang: "uz", title: mine("sec-art"), ...extra }));
  assert.equal((await save({ syncSections: "1", sectionIds: String(s.id) })).kind, "ok"); assert.equal(await db.article.count({ where: { id: a.id, sections: { some: { id: s.id } } } }), 1);
  assert.equal((await save({})).kind, "ok"); assert.equal(await db.article.count({ where: { id: a.id, sections: { some: { id: s.id } } } }), 1, "no marker: labels kept");
  assert.equal((await save({ syncSections: "1", sectionIds: "99999999" })).kind, "ok"); assert.equal(await db.article.count({ where: { id: a.id, sections: { some: {} } } }), 0, "unknown ids are ignored, unchecked labels are removed");
  await save({ syncSections: "1", sectionIds: String(s.id) });
  assert.equal((await SEC.deleteSectionCore(users.E, fd({ id: s.id }))).code, "forbidden");
  const d = await SEC.deleteSectionCore(users.A, fd({ id: s.id })); assert.equal(d.kind, "ok");
  assert.equal(await db.editorialSection.count({ where: { id: s.id } }), 0); assert.equal(await db.article.count({ where: { id: a.id } }), 1, "the article survives"); assert.equal((await SEC.deleteSectionCore(users.A, fd({ id: s.id }))).code, "not_found");
});

// ---------- special projects ----------
test("special projects: versions per language, slug uniqueness, publish state, attach / order / detach, delete keeps articles; permissions", { skip: SKIP }, async () => {
  const mk = (o: Record<string, string | number>) => fd({ id: 0, status: "DRAFT", ptitle_uz: mine("Лойиҳа"), pslug_uz: `loyiha-${RUN}`, ptitle_en: mine("Project"), pdesc_en: "About", ...o });
  assert.equal((await P.saveProjectCore(users.J, mk({}))).code, "forbidden");
  assert.equal((await P.saveProjectCore(users.E, fd({ id: 0 }))).code, "names_required", "at least one version");
  assert.equal((await P.saveProjectCore(users.E, mk({ ptitle_ru: "", pslug_ru: "only-slug" }))).code, "title_required");
  assert.equal((await P.saveProjectCore(users.E, mk({ coverId: 999999999 }))).code, "invalid", "unknown cover");
  const r = await P.saveProjectCore(users.E, mk({})); assert.equal(r.kind, "ok", r.code);
  const id = Number(/projects\/(\d+)/.exec(r.to)![1]); made.projects.push(id);
  const row = await db.specialProject.findUniqueOrThrow({ where: { id }, include: { translations: true } });
  assert.deepEqual(row.translations.map((x) => x.lang).sort(), ["en", "uz"]); assert.equal(row.status, "DRAFT"); assert.equal(await Q.findProject("uz", `loyiha-${RUN}`), null, "a draft project is not public");
  const dup = await P.saveProjectCore(users.E, mk({ ptitle_uz: mine("Бошқа") })); assert.equal(dup.code, "slug_taken", "same slug, same language, other project");
  const up = await P.saveProjectCore(users.E, mk({ id, status: "PUBLISHED", ptitle_qq: mine("Joybar") })); assert.equal(up.kind, "ok", up.code);
  assert.ok(await Q.findProject("uz", `loyiha-${RUN}`), "published project is public"); assert.equal((await db.specialProjectTranslation.count({ where: { projectId: id } })), 3);
  const drop = await P.saveProjectCore(users.E, mk({ id, status: "PUBLISHED", ptitle_en: "", pslug_en: "" })); assert.equal(drop.kind, "ok"); assert.equal(await db.specialProjectTranslation.count({ where: { projectId: id, lang: "en" } }), 0, "emptying a language removes only that version");
  // articles
  const a1 = await art("uz", "pa1", { status: "PUBLISHED", publishedAt: new Date(Date.now() - 5000) }, "PUBLISHED"), a2 = await art("uz", "pa2", { status: "PUBLISHED", publishedAt: new Date(Date.now() - 4000) }, "PUBLISHED");
  const at = (a: number) => P.attachArticleCore(users.E, fd({ projectId: id, articleId: a }));
  assert.equal((await P.attachArticleCore(users.J, fd({ projectId: id, articleId: a1.id }))).code, "forbidden"); assert.equal((await at(a1.id)).kind, "ok"); assert.equal((await at(a1.id)).kind, "ok", "repeat is harmless"); await at(a2.id);
  assert.equal(await db.articleProject.count({ where: { projectId: id } }), 2);
  const order = async () => (await Q.projectArticles("uz", id, 1)).items.map((x) => x.id);
  assert.deepEqual(await order(), [a1.id, a2.id]); await P.moveArticleCore(users.E, fd({ projectId: id, articleId: a2.id, dir: "up" })); assert.deepEqual(await order(), [a2.id, a1.id]);
  await P.moveArticleCore(users.E, fd({ projectId: id, articleId: a2.id, dir: "up" })); assert.deepEqual(await order(), [a2.id, a1.id], "already first: unchanged");
  assert.equal((await P.attachArticleCore(users.E, fd({ projectId: id, articleId: 99999999 }))).code, "not_found");
  // article form: the project picker
  const save = (extra: Record<string, string>) => S.saveArticleCore(users.E, form({ articleId: String(a1.id), lang: "uz", title: mine("pa1"), ...extra }));
  await save({ syncProjects: "1" }); assert.equal(await db.articleProject.count({ where: { projectId: id, articleId: a1.id } }), 0, "unchecked = detached"); await save({ syncProjects: "1", projectIds: String(id) }); assert.equal(await db.articleProject.count({ where: { projectId: id, articleId: a1.id } }), 1);
  await P.detachArticleCore(users.E, fd({ projectId: id, articleId: a1.id })); assert.equal(await db.articleProject.count({ where: { projectId: id } }), 1);
  // delete: only admins; articles survive
  assert.equal((await P.deleteProjectCore(users.E, fd({ id }))).code, "forbidden");
  const del = await P.deleteProjectCore(users.A, fd({ id })); assert.equal(del.kind, "ok");
  assert.equal(await db.specialProject.count({ where: { id } }), 0); assert.equal(await db.specialProjectTranslation.count({ where: { projectId: id } }), 0); assert.equal(await db.articleProject.count({ where: { projectId: id } }), 0);
  assert.equal(await db.article.count({ where: { id: { in: [a1.id, a2.id] } } }), 2, "attached articles are NOT deleted");
});
test("old articles keep working: a legacy form (no language, no new fields) still saves the Uzbek version and leaves labels, projects and other languages alone", { skip: SKIP }, async () => {
  const a = await art("uz", "legacy", { status: "PUBLISHED", publishedAt: new Date(Date.now() - 1000) }, "PUBLISHED"); await db.translation.create({ data: { articleId: a.id, lang: "ru", slug: `lg-ru-${RUN}`, title: mine("legacy-ru"), blocks: JSON.parse(mkDoc("rus")), status: "PUBLISHED" } });
  const r = await S.saveArticleCore(users.E, form({ articleId: String(a.id), title: mine("legacy edited") }, "edited uz")); assert.equal(r.kind, "ok", r.code);
  const uz = await db.translation.findUniqueOrThrow({ where: { articleId_lang: { articleId: a.id, lang: "uz" } } }), ru = await db.translation.findUniqueOrThrow({ where: { articleId_lang: { articleId: a.id, lang: "ru" } } });
  assert.ok(uz.title.includes("legacy edited")); assert.equal(uz.status, "PUBLISHED", "a live version stays live when edited"); assert.equal(ru.title, mine("legacy-ru")); assert.equal(ru.status, "PUBLISHED");
});
