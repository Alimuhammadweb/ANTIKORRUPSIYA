import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

// Guards the bug "Create post -> 404 Page Not Found": every /admin/... link in the code must resolve to a real page.tsx,
// and creating an article must be its own static route (not something that only works through the dynamic [id] route).
const SRC = join(process.cwd(), "src");
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(SRC);

const routes = files.filter((f) => /[\\/]app[\\/]admin[\\/].*page\.tsx$/.test(f)).map((f) => {
  const dir = relative(join(SRC, "app"), f).split(sep).slice(0, -1);
  return "/" + dir.filter((s) => !(s.startsWith("(") && s.endsWith(")"))).join("/");
});
const matches = (url: string) => routes.some((r) => { const a = r.split("/"), b = url.split("/"); return a.length === b.length && a.every((s, i) => s === b[i] || (s.startsWith("[") && s.endsWith("]"))); });

test("creating an article is an explicit static route", () => {
  assert.ok(existsSync(join(SRC, "app/admin/(panel)/articles/new/page.tsx")), "src/app/admin/(panel)/articles/new/page.tsx is missing");
  assert.ok(routes.includes("/admin/articles/new") && routes.includes("/admin/articles/[id]"));
});

test("every /admin/... link in the source points at an existing page", () => {
  const bad: string[] = [];
  for (const f of files.filter((x) => /\.(ts|tsx)$/.test(x))) {
    const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/["'`](\/admin(?:\/[A-Za-z0-9_\-[\]${}.]*)*)(?:\?[^"'`]*)?["'`]/g)) {
      const url = m[1].replace(/\$\{[^}]*\}/g, "1").replace(/\/+$/, "") || "/admin";
      if (!matches(url)) bad.push(`${relative(SRC, f)}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});
