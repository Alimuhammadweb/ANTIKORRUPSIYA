import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePublishIntent, EDGES, STATUSES, checkTransition, type Status } from "../src/lib/workflow";

// X2 (no database): what the "Publish" button of the article form may do is exactly what the workflow allows.
const J = { id: 1, role: "JOURNALIST" as const }, JP = { ...J, canPublish: true }, E = { id: 2, role: "EDITOR" as const }, S = { id: 4, role: "SUPER_ADMIN" as const };
const a = (status: Status, authorId = 1) => ({ status, authorId });

test("publish button: archived and rejected articles are refused for every role", () => {
  for (const u of [J, JP, E, S]) for (const st of ["ARCHIVED", "REJECTED"] as const) {
    const r = resolvePublishIntent(u, a(st)); assert.equal(r.ok && r.to === "PUBLISHED", false, `${u.role} ${st}`);
  }
  assert.deepEqual(resolvePublishIntent(JP, a("REJECTED")), { ok: false, code: "bad_transition" });
  assert.deepEqual(resolvePublishIntent(S, a("ARCHIVED")), { ok: false, code: "bad_transition" });
});
test("publish button: allowed cases", () => {
  assert.deepEqual(resolvePublishIntent(E, null), { ok: true, to: "PUBLISHED" });
  assert.deepEqual(resolvePublishIntent(E, a("PENDING")), { ok: true, to: "PUBLISHED" });
  assert.deepEqual(resolvePublishIntent(JP, a("DRAFT")), { ok: true, to: "PUBLISHED" });
  assert.deepEqual(resolvePublishIntent(J, a("DRAFT")), { ok: true, to: "PENDING" });
  assert.deepEqual(resolvePublishIntent(J, a("REJECTED")), { ok: true, to: "PENDING" });
  assert.deepEqual(resolvePublishIntent(J, null), { ok: true, to: "PENDING" });
  assert.deepEqual(resolvePublishIntent(E, a("PUBLISHED")), { ok: true, to: null }); // live article: just save
});
test("publish button: a publisher-journalist cannot publish somebody else's article", () => {
  assert.equal(resolvePublishIntent(JP, a("DRAFT", 9)).ok, false);
});
test("publish button never accepts a move that checkTransition would refuse", () => {
  for (const u of [J, JP, E, S]) for (const st of STATUSES) for (const author of [1, 9]) {
    const r = resolvePublishIntent(u, a(st, author));
    if (r.ok && r.to) { assert.ok(EDGES[st].includes(r.to)); assert.ok(checkTransition(u, a(st, author), r.to).ok); }
  }
});
