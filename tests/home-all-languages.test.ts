import { test } from "node:test";
import assert from "node:assert/strict";
import { SKIP, RUN } from "./_db";
import { fx } from "./_data";

// The homepage shows every published article whatever language it was posted in (Telegram bot posts can be in any language),
// newest first, and an unconfigured "HomeSection" table does not produce an empty page. Nothing is written to HomeSection.
test("homepage lists published articles of every language, newest first", { skip: SKIP }, async () => {
  const { db, sql } = await import("../src/lib/db");
  const { listArticles, ALL } = await import("../src/lib/queries");
  const { loadHome } = await import("../src/lib/home");
  const f = fx(db), ids: number[] = [], day = (n: number) => new Date(Date.now() - n * 86_400_000);
  try {
    const mk = async (lang: string, n: number, status = "PUBLISHED") => {
      const a = await f.article({ status, publishedAt: day(n), tr: [{ lang, slug: `${RUN}-${lang}-${n}`, title: `${RUN} ${lang} ${n}` }] }); ids.push(a.id); return a.id;
    };
    const uz = await mk("uz", 3), ru = await mk("ru", 2), qqc = await mk("qqc", 1), draft = await mk("en", 0, "DRAFT");
    for (const lang of ["uz", "ru", "en", "qqc"] as const) {
      const r = await listArticles(lang, ALL, { page: 1, take: 50 }), mine = r.items.filter((x) => ids.includes(x.id)).map((x) => x.id);
      assert.deepEqual(mine, [qqc, ru, uz], `${lang}: all languages, newest first, draft hidden`);
      assert.ok(r.items.every((x) => x.translations.length === 1), `${lang}: one translation per card`);
    }
    if ((await db.count(sql`SELECT count(*) FROM "HomeSection"`)) === 0) { // unconfigured table: built-in blocks, in memory only
      for (const lang of ["uz", "ru"] as const) {
        const blocks = await loadHome(lang), all = blocks.flatMap((b) => b.items.map((x) => x.id));
        assert.ok(blocks.length >= 3, `${lang}: built-in blocks are present without any HomeSection row`);
        // HERO needs a cover, so with no covers the newest articles go to SECONDARY (then LATEST), newest first; none is lost, the draft never appears
        const shown = blocks.filter((b) => ["SECONDARY", "LATEST"].includes(b.kind)).flatMap((b) => b.items.map((x) => x.id)).filter((id) => ids.includes(id));
        assert.deepEqual(shown, [qqc, ru, uz], `${lang}: every language is on the homepage, newest first`);
        assert.ok(!all.includes(draft), `${lang}: draft hidden`);
      }
      assert.equal(await db.count(sql`SELECT count(*) FROM "HomeSection"`), 0, "nothing was written");
    }
    { // forced standard blocks (used when the configured blocks hold no article): same result, whatever HomeSection contains
      const shown = (await loadHome("ru", { defaults: true })).flatMap((b) => b.items.map((x) => x.id)).filter((id) => ids.includes(id));
      assert.deepEqual([...new Set(shown)], [qqc, ru, uz]);
    }
  } finally { await f.cleanArticles(ids, [], RUN); }
});
