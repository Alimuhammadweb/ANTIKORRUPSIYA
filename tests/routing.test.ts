import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { LANGS, hp, splitPath } from "../src/lib/locales";
import { middleware, config } from "../src/middleware";

// Default language (Uzbek Cyrillic) has no URL prefix; the other five keep theirs.
test("hp(): the default language has no prefix, every other language keeps it", () => {
  assert.equal(hp("uz"), "/"); assert.equal(hp("uz", "/"), "/"); assert.equal(hp("uz", ""), "/"); assert.equal(hp("uz", "/latest"), "/latest"); assert.equal(hp("uz", "/article/x?page=2"), "/article/x?page=2");
  for (const l of LANGS.filter((x) => x !== "uz")) { assert.equal(hp(l), `/${l}`); assert.equal(hp(l, "/"), `/${l}`); assert.equal(hp(l, "/latest"), `/${l}/latest`); assert.equal(hp(l, "/category/a-b"), `/${l}/category/a-b`); }
});
test("splitPath() is the inverse of hp(), and still understands legacy /uz paths", () => {
  for (const l of LANGS) for (const p of ["/", "/latest", "/article/some-slug", "/category/x"]) assert.deepEqual(splitPath(hp(l, p)), [l, p], `${l} ${p}`);
  assert.deepEqual(splitPath("/uz/article/x"), ["uz", "/article/x"]); assert.deepEqual(splitPath("/uz"), ["uz", "/"]); assert.deepEqual(splitPath("/ru/"), ["ru", "/"]);
});
const run = (path: string, cookie?: string) => middleware(new NextRequest(`https://site.test${path}`, cookie ? { headers: { cookie } } : undefined));
const rewrite = (r: Response) => r.headers.get("x-middleware-rewrite"), loc = (r: Response) => r.headers.get("location");
test("middleware: /uz and /uz/... redirect permanently to the unprefixed URL, query kept, no loop", () => {
  for (const [from, to] of [["/uz", "/"], ["/uz/", "/"], ["/uz/latest", "/latest"], ["/uz/latest?page=2", "/latest?page=2"], ["/uz/article/some-slug", "/article/some-slug"], ["/uz/category/x?a=1&b=2", "/category/x?a=1&b=2"]]) {
    const r = run(from); assert.equal(r.status, 308, from); assert.equal(loc(r), `https://site.test${to}`, from);
    const again = run(to.split("?")[0]); assert.notEqual(again.status, 308, `${to} must not redirect again`); assert.ok(rewrite(again), `${to} is rewritten internally`);
  }
});
test("middleware: unprefixed paths are rewritten INTERNALLY to /uz/..., so the address bar keeps the clean URL", () => {
  assert.equal(rewrite(run("/")), "https://site.test/uz"); assert.equal(rewrite(run("/latest")), "https://site.test/uz/latest");
  assert.equal(rewrite(run("/article/some-slug")), "https://site.test/uz/article/some-slug"); assert.equal(rewrite(run("/search?q=a")), "https://site.test/uz/search?q=a");
  assert.equal(run("/latest").status, 200, "a rewrite is not a redirect");
});
test("middleware: the five other languages pass through unchanged (including look-alikes such as /uzl)", () => {
  for (const l of ["uzl", "qq", "qqc", "ru", "en"]) for (const p of [`/${l}`, `/${l}/latest`, `/${l}/article/x`]) { const r = run(p); assert.equal(r.status, 200, p); assert.equal(rewrite(r), null, p); assert.equal(loc(r), null, p); }
  assert.ok(rewrite(run("/uzx")), "/uzx is not a language: treated as an unprefixed Uzbek path (404 page there)");
});
test("middleware: /admin keeps its own session gate and is never rewritten", () => {
  const anon = run("/admin/articles"); assert.equal(anon.status, 307); assert.equal(loc(anon), "https://site.test/admin/login");
  assert.equal(run("/admin/login").status, 200); assert.equal(rewrite(run("/admin/login")), null);
  const ok = run("/admin/articles", "session=abc"); assert.equal(ok.status, 200); assert.equal(rewrite(ok), null);
});
test("middleware matcher skips API routes, Next internals and anything with a file extension (robots.txt, sitemap.xml, icons, /brand, media)", () => {
  const re = new RegExp(`^${config.matcher[0]}$`);
  for (const p of ["/", "/latest", "/uz", "/ru/latest", "/article/some-slug", "/admin/articles"]) assert.ok(re.test(p), `${p} goes through the middleware`);
  for (const p of ["/robots.txt", "/sitemap.xml", "/favicon.ico", "/brand/logo.png", "/api/switch", "/api/admin/upload", "/_next/static/chunks/a.js", "/icon.png"]) assert.ok(!re.test(p), `${p} must not be touched`);
});
test("SEO URLs: canonical and x-default of the default language are unprefixed, other languages are prefixed", async () => {
  const { alternatesFor, abs } = await import("../src/lib/seo"); const root = abs("uz").replace(/\/$/, "");
  assert.equal(abs("uz", "/latest"), `${root}/latest`); assert.equal(abs("ru", "/latest"), `${root}/ru/latest`); assert.equal(abs("en"), `${root}/en`);
  const a = alternatesFor("uz", "/latest"); assert.equal(a.canonical, `${root}/latest`); assert.equal(a.languages["x-default"], `${root}/latest`); assert.equal(a.languages["uz-Cyrl"], `${root}/latest`);
  assert.equal(a.languages["ru"], `${root}/ru/latest`); assert.equal(a.languages["kaa-Latn"], `${root}/qq/latest`); assert.equal(Object.keys(a.languages).length, 7);
  assert.equal(alternatesFor("ru", "/latest").canonical, `${root}/ru/latest`); assert.equal(alternatesFor("uz", "").languages["x-default"].replace(root, ""), "/");
  for (const u of Object.values(a.languages)) assert.ok(!/\/uz(\/|$)/.test(u.replace(root, "")), `no /uz in ${u}`);
});
