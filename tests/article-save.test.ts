import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { SKIP, RUN } from "./_db";

// B5 (same-title articles never overwrite each other) and X2 (publishing follows the workflow on the server). Runs against TEST_DATABASE_URL only.
type Db = typeof import("../src/lib/db")["db"];
let db: Db, S: typeof import("../src/lib/article-save");
type U = { id: number; role: "JOURNALIST" | "EDITOR" | "ADMIN" | "SUPER_ADMIN"; canPublish: boolean };
const users: Record<string, U> = {};
const DOC = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Body text" }] }] });
const key = () => crypto.randomUUID();
const form = (o: Record<string, string>) => { const f = new FormData(); f.set("doc", DOC); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const idOf = (to: string) => Number(/articles\/(\d+)/.exec(to)?.[1]);
const titleOf = (s: string) => `${s} ${RUN}`;

before(async () => {
  if (SKIP) return;
  db = (await import("../src/lib/db")).db; S = await import("../src/lib/article-save");
  for (const [k, role, canPublish] of [["J", "JOURNALIST", false], ["JP", "JOURNALIST", true], ["E", "EDITOR", false], ["A", "ADMIN", false], ["S", "SUPER_ADMIN", false]] as const) {
    const u = await db.user.create({ data: { email: `${RUN}-${k}@test.local`, name: `${RUN} ${k}`, passwordHash: "x", role, canPublish } });
    users[k] = { id: u.id, role, canPublish };
  }
});
after(async () => {
  if (SKIP) return;
  const ids = (await db.article.findMany({ where: { OR: [{ authorId: { in: Object.values(users).map((u) => u.id) } }, { translations: { some: { title: { contains: RUN } } } }] }, select: { id: true } })).map((a) => a.id);
  await db.activity.deleteMany({ where: { articleId: { in: ids } } });
  await db.article.deleteMany({ where: { id: { in: ids } } });
  await db.platformSetting.deleteMany({ where: { key: { startsWith: "article-form:" }, AND: { key: { in: (await db.platformSetting.findMany({ where: { key: { startsWith: "article-form:" } } })).filter((r) => Object.values(users).some((u) => r.key.startsWith(`article-form:${u.id}:`))).map((r) => r.key) } } } });
  await db.user.deleteMany({ where: { id: { in: Object.values(users).map((u) => u.id) } } });
  await db.$disconnect();
});

/** An article in a given state, written directly (as if it had gone through the workflow earlier). */
const seed = async (status: "DRAFT" | "PENDING" | "APPROVED" | "SCHEDULED" | "PUBLISHED" | "REJECTED" | "ARCHIVED", author: U, title = titleOf(`seed-${status}`)) =>
  db.article.create({ data: { status, authorId: author.id, publishedAt: status === "PUBLISHED" || status === "ARCHIVED" ? new Date(Date.now() - 1000) : null, translations: { create: { lang: "uz", title, slug: `${RUN}-${Math.random().toString(36).slice(2, 8)}`, blocks: JSON.parse(DOC) } } }, include: { translations: true } });
const state = async (id: number) => { const a = await db.article.findUniqueOrThrow({ where: { id }, include: { translations: true } }); return { status: a.status, publishedAt: a.publishedAt, updatedAt: a.updatedAt, title: a.translations[0].title, blocks: JSON.stringify(a.translations[0].blocks), log: await db.activity.count({ where: { articleId: id } }) }; };

// ---------------- B5 ----------------
test("B5: two new articles with the same title by the same author are two separate records", { skip: SKIP }, async () => {
  const t = titleOf("same title");
  const r1 = await S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save", formKey: key() }));
  const r2 = await S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save", formKey: key(), description: "second" }));
  assert.equal(r1.kind, "ok"); assert.equal(r2.kind, "ok");
  const id1 = idOf(r1.to), id2 = idOf(r2.to);
  assert.ok(id1 && id2 && id1 !== id2, "different ids");
  assert.equal(await db.article.count({ where: { authorId: users.J.id, translations: { some: { title: t } } } }), 2);
  assert.notEqual((await db.translation.findFirstOrThrow({ where: { articleId: id1 } })).slug, (await db.translation.findFirstOrThrow({ where: { articleId: id2 } })).slug, "slugs stay unique");

  // editing the first one changes the first one only
  const before2 = await state(id2);
  const e = await S.saveArticleCore(users.J, form({ articleId: String(id1), title: t, intent: "save", description: "edited first" }));
  assert.equal(e.kind, "ok"); assert.equal(e.code, "1");
  assert.equal((await db.translation.findFirstOrThrow({ where: { articleId: id1 } })).description, "edited first");
  assert.deepEqual(await state(id2), before2, "the second article is untouched");
  assert.equal((await db.translation.findFirstOrThrow({ where: { articleId: id2 } })).description, "second");
});

test("B5: forms without a key (old tabs) also create separate articles - the title never decides", { skip: SKIP }, async () => {
  const t = titleOf("no key");
  await S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save" }));
  await S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save" }));
  assert.equal(await db.article.count({ where: { authorId: users.J.id, translations: { some: { title: t } } } }), 2);
});

test("B5: a repeated submit of the same form (same key) never creates a second article; it is a save of the first", { skip: SKIP }, async () => {
  const t = titleOf("repeat"), k = key();
  const r1 = await S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save", formKey: k }));
  const r2 = await S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save", formKey: k }));
  const r3 = await S.saveArticleCore(users.J, form({ articleId: "0", title: t + " v2", intent: "save", formKey: k })); // back button, edited, sent again
  assert.equal(idOf(r1.to), idOf(r2.to)); assert.equal(idOf(r1.to), idOf(r3.to));
  assert.equal(await db.article.count({ where: { authorId: users.J.id, translations: { some: { title: { startsWith: t } } } } }), 1);
  assert.equal((await db.translation.findFirstOrThrow({ where: { articleId: idOf(r1.to) } })).title, t + " v2", "no edit is lost");
  // another author's identical key is a different form
  const other = await S.saveArticleCore(users.JP, form({ articleId: "0", title: t, intent: "save", formKey: k }));
  assert.notEqual(idOf(other.to), idOf(r1.to));
});

test("B5: simultaneous submits of the same form create exactly one article", { skip: SKIP }, async () => {
  const t = titleOf("parallel"), k = key();
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => S.saveArticleCore(users.J, form({ articleId: "0", title: t, intent: "save", formKey: k }))));
  assert.ok(rs.every((r) => r.kind === "ok"), JSON.stringify(rs.map((r) => r.code)));
  assert.equal(new Set(rs.map((r) => idOf(r.to))).size, 1);
  assert.equal(await db.article.count({ where: { authorId: users.J.id, translations: { some: { title: t } } } }), 1);
});

test("B5: creating and updating are separate: an unknown id is refused and creates nothing; foreign articles cannot be edited by id", { skip: SKIP }, async () => {
  const n = await db.article.count();
  const r = await S.saveArticleCore(users.J, form({ articleId: "999999999", title: titleOf("ghost"), intent: "save", formKey: key() }));
  assert.equal(r.code, "not_found"); assert.equal(await db.article.count(), n);
  const theirs = await seed("DRAFT", users.JP, titleOf("theirs")), b = await state(theirs.id);
  assert.equal((await S.saveArticleCore(users.J, form({ articleId: String(theirs.id), title: "hijack", intent: "save" }))).code, "forbidden");
  assert.deepEqual(await state(theirs.id), b);
});

// ---------------- X2 ----------------
test("X2: an editor publishes a draft; status, publishedAt and the audit log are written", { skip: SKIP }, async () => {
  const a = await seed("DRAFT", users.J);
  const r = await S.saveArticleCore(users.E, form({ articleId: String(a.id), title: a.translations[0].title, intent: "publish" }));
  assert.equal(r.code, "post_published"); const s = await state(a.id);
  assert.equal(s.status, "PUBLISHED"); assert.ok(s.publishedAt);
  assert.ok(await db.activity.findFirst({ where: { articleId: a.id, action: { contains: "→ PUBLISHED" } } }), "audit log entry");
  // brand-new article published in one go by an editor
  const n = await S.saveArticleCore(users.E, form({ articleId: "0", title: titleOf("new live"), intent: "publish", formKey: key() }));
  assert.equal(n.code, "post_published");
});

test("X2: an ARCHIVED article cannot be published through the save form, by anyone (nothing is written)", { skip: SKIP }, async () => {
  for (const who of ["E", "A", "S", "JP"] as const) {
    const a = await seed("ARCHIVED", who === "JP" ? users.JP : users.J), b = await state(a.id);
    const r = await S.saveArticleCore(users[who], form({ articleId: String(a.id), title: "changed by " + who, intent: "publish" }));
    assert.equal(r.kind, "e", who); assert.ok(["bad_transition", "forbidden"].includes(r.code), `${who}: ${r.code}`);
    assert.deepEqual(await state(a.id), b, `${who}: archived article untouched (status, text, log)`);
  }
});

test("X2: a REJECTED article cannot be published by its journalist, even one with publish rights; an editor cannot skip the workflow either", { skip: SKIP }, async () => {
  const a = await seed("REJECTED", users.JP), b = await state(a.id);
  const r = await S.saveArticleCore(users.JP, form({ articleId: String(a.id), title: "sneaky", intent: "publish" }));
  assert.equal(r.kind, "e"); assert.equal(r.code, "bad_transition"); assert.deepEqual(await state(a.id), b);
  const r2 = await S.saveArticleCore(users.E, form({ articleId: String(a.id), title: "editor sneaky", intent: "publish" }));
  assert.equal(r2.code, "bad_transition"); assert.deepEqual(await state(a.id), b);
  // the same through the status buttons
  const viaButton = await S.changeStatusCore(users.JP, form({ articleId: String(a.id), to: "PUBLISHED" }));
  assert.equal(viaButton.code, "bad_transition"); assert.deepEqual(await state(a.id), b);
  const viaEditor = await S.changeStatusCore(users.S, form({ articleId: String(a.id), to: "PUBLISHED" }));
  assert.equal(viaEditor.code, "bad_transition"); assert.deepEqual(await state(a.id), b);
});

test("X2: allowed workflows still work (journalist resubmits a rejected article; editor reviews, approves, publishes; JP publishes own draft)", { skip: SKIP }, async () => {
  const rej = await seed("REJECTED", users.J);
  const re = await S.saveArticleCore(users.J, form({ articleId: String(rej.id), title: rej.translations[0].title, intent: "publish" }));
  assert.equal(re.code, "post_submitted"); assert.equal((await state(rej.id)).status, "PENDING");
  assert.equal((await S.changeStatusCore(users.J, form({ articleId: String(rej.id), to: "PUBLISHED" }))).code, "forbidden", "a plain journalist cannot publish");
  assert.equal((await S.changeStatusCore(users.E, form({ articleId: String(rej.id), to: "APPROVED" }))).kind, "ok");
  assert.equal((await S.changeStatusCore(users.E, form({ articleId: String(rej.id), to: "PUBLISHED" }))).code, "post_published");
  assert.equal((await state(rej.id)).status, "PUBLISHED");
  assert.equal(await db.activity.count({ where: { articleId: rej.id, action: { startsWith: "status " } } }), 2, "every status change is logged");
  const mine = await seed("DRAFT", users.JP);
  assert.equal((await S.saveArticleCore(users.JP, form({ articleId: String(mine.id), title: mine.translations[0].title, intent: "publish" }))).code, "post_published");
  const notMine = await seed("DRAFT", users.J);
  assert.equal((await S.saveArticleCore(users.JP, form({ articleId: String(notMine.id), title: "x", intent: "publish" }))).code, "forbidden");
  const pend = await seed("PENDING", users.J); // editor "publish" on a submitted article
  assert.equal((await S.saveArticleCore(users.E, form({ articleId: String(pend.id), title: pend.translations[0].title, intent: "publish" }))).code, "post_published");
  const live = await seed("PUBLISHED", users.J); // saving edits of a live article keeps it live
  assert.equal((await S.saveArticleCore(users.E, form({ articleId: String(live.id), title: "edited live " + RUN, intent: "save" }))).kind, "ok"); assert.equal((await state(live.id)).status, "PUBLISHED");
});

test("X2: unauthorised or impossible status buttons write nothing", { skip: SKIP }, async () => {
  const cases: [string, "DRAFT" | "PENDING" | "ARCHIVED" | "PUBLISHED", U, string][] = [
    ["ARCHIVED", "PUBLISHED", users.S, "bad_transition"], ["ARCHIVED", "PENDING", users.E, "bad_transition"], ["PUBLISHED", "PENDING", users.E, "bad_transition"],
    ["DRAFT", "ARCHIVED", users.J, "forbidden"], ["PENDING", "PUBLISHED", users.J, "forbidden"],
  ];
  for (const [from, to, who, code] of cases) {
    const a = await seed(from as "ARCHIVED", users.J), b = await state(a.id);
    const r = await S.changeStatusCore(who, form({ articleId: String(a.id), to })); assert.equal(r.code, code, `${from}->${to}`); assert.deepEqual(await state(a.id), b);
  }
  const a = await seed("DRAFT", users.E), b = await state(a.id);
  assert.equal((await S.changeStatusCore(users.E, form({ articleId: String(a.id), to: "NONSENSE" }))).code, "bad_transition"); assert.deepEqual(await state(a.id), b);
});

test("X2: two simultaneous status changes cannot both succeed (the second sees the new status)", { skip: SKIP }, async () => {
  const a = await seed("PUBLISHED", users.J);
  const rs = await Promise.all([S.changeStatusCore(users.E, form({ articleId: String(a.id), to: "ARCHIVED" })), S.changeStatusCore(users.A, form({ articleId: String(a.id), to: "DRAFT" }))]);
  assert.equal(rs.filter((r) => r.kind === "ok").length, 1, JSON.stringify(rs.map((r) => r.code)));
  assert.equal(await db.activity.count({ where: { articleId: a.id, action: { startsWith: "status " } } }), 1);
});
