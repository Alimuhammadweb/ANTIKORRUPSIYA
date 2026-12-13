import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { SKIP, RUN } from "./_db";
import { startCloudinaryMock } from "./_cloudinary-mock";
import { fx } from "./_data";
import { jpegWithGps, pngWithGps, webpWithGps, hasSecret, PDF, MP4, raw } from "./_fixtures";
import sharp from "sharp";
import { metadataContainers } from "../src/lib/image-clean";
import { sql } from "../src/lib/sql";

// B1 (Telegram bot must never delete media that existed before the request), X1 (EXIF / GPS never reach storage), and the Cloudinary storage itself:
// upload, URL + public_id in PostgreSQL, delete, rollback of failed requests, and the one-off migration of the old PostgreSQL-stored files.
// Cloudinary is replaced by a local server that speaks its signed upload / destroy API, so the real SDK code path runs. Runs against TEST_DATABASE_URL only.
type Db = typeof import("../src/lib/db")["db"];
type Row = { id: number; publicId: string; path: string; kind: string; mime: string; size: number; width: number | null; height: number | null; sha256: string | null; filename: string; cloudinaryPublicId: string | null; resourceType: string | null };
let db: Db, F: ReturnType<typeof fx>, media: typeof import("../src/lib/media"), bot: typeof import("../src/app/api/bot/posts/route"), serve: typeof import("../src/app/api/media/[file]/route");
let NextRequest: typeof import("next/server").NextRequest, cld: Awaited<ReturnType<typeof startCloudinaryMock>>;
const SECRET = `s-${RUN}`, TG = "424242", name = (s: string) => `${RUN}-${s}`;
const articleIds: number[] = [];
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const row = (id: number) => db.one<Row>(sql`SELECT * FROM "Media" WHERE "id" = ${id}`);
const byName = (n: string) => db.maybe<Row>(sql`SELECT * FROM "Media" WHERE "filename" = ${n}`);
const nRows = (n: string) => db.count(sql`SELECT count(*) FROM "Media" WHERE "filename" = ${n}`);
/** the file's bytes as Cloudinary holds them (what a visitor's browser would download from the stored URL) */
const bytesOf = async (id: number) => { const b = cld.byUrl((await row(id)).path); assert.ok(b, `no Cloudinary asset behind media #${id}`); return Buffer.from(b); };
const hasAsset = async (id: number) => !!cld.byUrl((await row(id)).path);
let seq = 0;
const post = (files: { buf: Buffer; name: string; type?: string }[], extra: Record<string, string> = {}, key?: string) => {
  const f = new FormData(); f.set("title", `Title ${RUN} ${seq}`); f.set("text", `Body ${RUN} ${seq}`);
  for (const x of files) f.append("images", new File([new Uint8Array(x.buf)], x.name, { type: x.type ?? "image/jpeg" }));
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return bot.POST(new NextRequest("http://localhost/api/bot/posts", { method: "POST", body: f, headers: { authorization: `Bearer ${SECRET}`, "x-telegram-user-id": TG, "x-forwarded-for": `10.9.${seq >> 8}.${seq++ & 255}`, "idempotency-key": key ?? `${RUN}-${seq}` } }));
};
const newCleanJpeg = (seed: number) => { const r = raw(40, 30, 3, seed); return sharp(r.data, { raw: r.info }).jpeg({ quality: 90 }).toBuffer(); };
const legacyGet = (publicId: string, ext: string, headers: Record<string, string> = {}) => serve.GET(new NextRequest(`http://localhost/api/media/${publicId}.${ext}`, { headers }), { params: Promise.resolve({ file: `${publicId}.${ext}` }) });

before(async () => {
  if (SKIP) return;
  cld = await startCloudinaryMock(); process.env.CLOUDINARY_URL = cld.cloudinaryUrl; // before the modules that use the SDK are imported
  process.env.BOT_API_SECRET = SECRET; process.env.TELEGRAM_ADMIN_IDS = TG;
  ({ db } = await import("../src/lib/db")); F = fx(db); media = await import("../src/lib/media"); bot = await import("../src/app/api/bot/posts/route"); serve = await import("../src/app/api/media/[file]/route");
  ({ NextRequest } = await import("next/server"));
});
after(async () => {
  if (SKIP) return;
  await db.exec(sql`DELETE FROM "Article" WHERE "id" = ANY(${sql.ints(articleIds)})`);
  await db.exec(sql`DELETE FROM "Article" a WHERE EXISTS (SELECT 1 FROM "Translation" t WHERE t."articleId" = a."id" AND t."title" LIKE ${`%${RUN}%`})`);
  await db.exec(sql`DELETE FROM "Media" WHERE "filename" LIKE ${`${RUN}%`}`); // cascades the legacy stored bytes
  await db.end(); await cld.close();
});

/** An article that uses a picture as cover, album item and inside its body: three kinds of "other article references this file". */
async function articleUsing(m: { id: number; path: string }) {
  const a = await F.article({ status: "PUBLISHED", publishedAt: new Date(), coverId: m.id, images: [{ mediaId: m.id, position: 0 }], tr: [{ lang: "uz", title: `Other article ${RUN}`, slug: `other-${RUN}-${m.id}`, blocks: { type: "doc", content: [{ type: "image", attrs: { src: m.path } }] } }] });
  articleIds.push(a.id); return a;
}

// ---------------- storage in Cloudinary ----------------
test("storage: an upload goes to Cloudinary; PostgreSQL keeps the URL and the public_id, not the bytes", { skip: SKIP }, async () => {
  const buf = await newCleanJpeg(901), up0 = cld.stats.uploads;
  const { media: m, reused } = await media.storeBuffer(buf, name("store.jpg"));
  assert.equal(reused, false); assert.equal(cld.stats.uploads, up0 + 1);
  assert.match(m.path, /^https:\/\/res\.cloudinary\.com\/testcloud\/image\/upload\/v1\/antikorr\/[0-9a-f-]{36}$/, "path is the Cloudinary https URL");
  assert.equal(m.cloudinaryPublicId, `antikorr/${m.publicId}`); assert.equal(m.resourceType, "image");
  const held = await bytesOf(m.id); assert.equal(sha(held), m.sha256, "the asset holds exactly the (cleaned) bytes the row describes"); assert.equal(m.size, held.length);
  assert.equal(await db.count(sql`SELECT count(*) FROM "MediaFile" WHERE "mediaId" = ${m.id}`), 0, "no bytes are written to PostgreSQL any more");
  assert.deepEqual([m.width, m.height], [40, 30]);
  assert.deepEqual([(await media.storeBuffer(Buffer.concat([PDF, Buffer.from(`${RUN}s`)]), name("s.pdf"))).media.resourceType, (await media.storeBuffer(Buffer.concat([MP4, Buffer.from(`${RUN}s`)]), name("s.mp4"))).media.resourceType], ["raw", "video"]);
  assert.match((await byName(name("s.pdf")))!.cloudinaryPublicId!, /^antikorr\/[0-9a-f-]{36}\.pdf$/, "a raw asset keeps its extension");
});
test("storage: a failed Cloudinary upload writes NOTHING to the database and is reported", { skip: SKIP }, async () => {
  const before = await db.count(sql`SELECT count(*) FROM "Media"`);
  cld.failNextUploads(1);
  const buf = await newCleanJpeg(910);
  await assert.rejects(() => media.storeBuffer(buf, name("fail-up.jpg")), /cloudinary_upload_failed/);
  assert.equal(await db.count(sql`SELECT count(*) FROM "Media"`), before, "no row without a file behind it");
});
test("storage: if the row cannot be saved after the upload, the uploaded asset is removed again (no invisible orphan)", { skip: SKIP }, async () => {
  // a real INSERT failure after a successful upload: the uploader id does not exist (foreign key violation)
  const buf = await newCleanJpeg(911), assetsBefore = cld.assets.size, ups = cld.stats.uploads, dels = cld.stats.destroys;
  await assert.rejects(() => media.storeBuffer(buf, name("orphan.jpg"), 2_000_000_000));
  assert.equal(cld.stats.uploads, ups + 1, "the file WAS uploaded"); assert.equal(cld.stats.destroys, dels + 1, "and removed again"); assert.equal(cld.assets.size, assetsBefore, "no orphan asset");
  assert.equal(await nRows(name("orphan.jpg")), 0);
});
test("storage: deleting a file removes the row AND the Cloudinary asset; a Cloudinary failure is logged, never blocks the delete", { skip: SKIP }, async () => {
  const a = (await media.storeBuffer(await newCleanJpeg(920), name("del-a.jpg"))).media, b = (await media.storeBuffer(await newCleanJpeg(921), name("del-b.jpg"))).media;
  assert.ok(await hasAsset(a.id)); await media.removeMedia(a);
  assert.equal(await nRows(name("del-a.jpg")), 0); assert.equal(cld.byUrl(a.path), null, "asset deleted from Cloudinary");
  cld.failNextDestroys(1); await media.removeMedia(b); assert.equal(await nRows(name("del-b.jpg")), 0, "row deleted even though Cloudinary refused");
  await media.removeMedia({ id: a.id }); // already gone: harmless
});
test("storage: usageOf finds cover, album and body references by the Cloudinary URL", { skip: SKIP }, async () => {
  const m = (await media.storeBuffer(await newCleanJpeg(930), name("use.jpg"))).media, o = await articleUsing(m);
  const u = await media.usageOf(m); assert.deepEqual(u.map((x) => x.where).sort(), ["album", "body", "cover"]); assert.ok(u.every((x) => x.id === o.id));
  assert.equal((await media.usageOf((await media.storeBuffer(await newCleanJpeg(931), name("unused.jpg"))).media)).length, 0);
});
test("storage: the same bytes uploaded at the same moment give one row and one asset", { skip: SKIP }, async () => {
  const buf = await newCleanJpeg(940), before = cld.assets.size;
  const rs = await Promise.all([1, 2, 3, 4].map((i) => media.storeBuffer(buf, name(`par-${i}.jpg`))));
  assert.equal(new Set(rs.map((r) => r.media.id)).size, 1); assert.equal(rs.filter((r) => !r.reused).length, 1);
  assert.equal(cld.assets.size, before + 1, "the losing uploads were cleaned up");
});
test("storage: a missing or malformed CLOUDINARY_URL fails clearly before anything is written", { skip: SKIP }, async () => {
  const keep = process.env.CLOUDINARY_URL; process.env.CLOUDINARY_URL = "";
  const before = await db.count(sql`SELECT count(*) FROM "Media"`);
  try { await assert.rejects(() => media.storeBuffer(Buffer.concat([PDF, Buffer.from(`${RUN}cfg`)]), name("cfg.pdf")), /storage_not_configured/); } finally { process.env.CLOUDINARY_URL = keep; }
  assert.equal(await db.count(sql`SELECT count(*) FROM "Media"`), before);
});
test("legacy URL: /api/media/<uuid>.<ext> redirects permanently to Cloudinary for migrated files and still serves not-yet-migrated bytes from PostgreSQL", { skip: SKIP }, async () => {
  const m = (await media.storeBuffer(await newCleanJpeg(950), name("redir.jpg"))).media;
  const r = await legacyGet(m.publicId, "jpg"); assert.equal(r.status, 308); assert.equal(r.headers.get("location"), m.path);
  assert.equal((await legacyGet(m.publicId, "png")).status, 404, "wrong extension");
  const bytes = await newCleanJpeg(951), l = await F.legacyMedia({ filename: name("old.jpg"), buf: bytes, mime: "image/jpeg", kind: "IMAGE", ext: "jpg", sha256: sha(bytes) });
  const s = await legacyGet(l.publicId, "jpg"); assert.equal(s.status, 200); assert.equal(Buffer.compare(Buffer.from(await s.arrayBuffer()), bytes), 0, "not migrated yet: still served from PostgreSQL");
  assert.equal((await legacyGet(crypto.randomUUID(), "jpg")).status, 404);
});

// ---------------- B1 ----------------
test("B1: a failing request never deletes a picture that existed before it, nor other articles' links to it", { skip: SKIP }, async () => {
  const preBytes = await newCleanJpeg(1), usedBytes = await newCleanJpeg(2);
  const pre = (await media.storeBuffer(preBytes, name("pre.jpg"))).media;           // exists, referenced by nobody (what the old code would have deleted)
  const used = (await media.storeBuffer(usedBytes, name("used.jpg"))).media;        // exists and is used by another article
  const other = await articleUsing(used);
  const fresh = await newCleanJpeg(3); // bytes the database has never seen
  const articlesBefore = await db.count(sql`SELECT count(*) FROM "Article"`), assetsBefore = cld.assets.size;

  const res = await post([{ buf: preBytes, name: name("resend-pre.jpg") }, { buf: usedBytes, name: name("resend-used.jpg") }, { buf: fresh, name: name("fresh.jpg") }, { buf: Buffer.from("definitely not a picture"), name: name("broken.jpg") }]);
  assert.equal(res.status, 422, "the request fails because of the broken file");

  assert.ok(await db.maybe(sql`SELECT 1 FROM "Media" WHERE "id" = ${pre.id}`), "pre-existing unused picture survives");
  assert.equal(sha(await bytesOf(pre.id)), pre.sha256, "its file is still in Cloudinary, unchanged");
  assert.ok(await db.maybe(sql`SELECT 1 FROM "Media" WHERE "id" = ${used.id}`), "pre-existing used picture survives"); assert.ok(await hasAsset(used.id));
  const o = (await F.art(other.id))!, imgs = await db.count(sql`SELECT count(*) FROM "ArticleImage" WHERE "articleId" = ${other.id}`), trs = await F.trs(other.id);
  assert.equal(o.coverId, used.id, "cover link intact"); assert.equal(imgs, 1, "album link intact");
  assert.ok(JSON.stringify(trs[0].blocks).includes(used.path), "body link intact");
  assert.equal(await db.count(sql`SELECT count(*) FROM "Article"`), articlesBefore, "no article was created");
  assert.equal(await nRows(name("fresh.jpg")), 0, "the picture the failed request created is gone from the database");
  assert.equal(cld.assets.size, assetsBefore, "... and from Cloudinary");
});

test("B1: files that THIS request created and nobody uses are cleaned up after a failure (rows and Cloudinary assets)", { skip: SKIP }, async () => {
  const a = await newCleanJpeg(11), b = await newCleanJpeg(12), assetsBefore = cld.assets.size;
  const res = await post([{ buf: a, name: name("new-a.jpg") }, { buf: b, name: name("new-b.jpg") }, { buf: Buffer.from("broken"), name: name("broken2.jpg") }]);
  assert.equal(res.status, 422);
  assert.equal(await nRows(name("new-a.jpg")) + await nRows(name("new-b.jpg")), 0, "rows removed"); assert.equal(cld.assets.size, assetsBefore, "assets removed with them");
});

test("B1: a non-image sent as a picture fails and is cleaned if it was new, kept if it already existed", { skip: SKIP }, async () => {
  const preDoc = (await media.storeBuffer(PDF, name("pre.pdf"))).media;
  const res = await post([{ buf: PDF, name: name("again.pdf"), type: "application/pdf" }]);
  assert.equal(res.status, 422);
  assert.ok(await db.maybe(sql`SELECT 1 FROM "Media" WHERE "id" = ${preDoc.id}`), "the existing PDF is not deleted"); assert.ok(await hasAsset(preDoc.id));
  const video = Buffer.concat([MP4, Buffer.from(RUN)]); // new bytes
  assert.equal((await post([{ buf: video, name: name("clip.mp4"), type: "video/mp4" }])).status, 422);
  assert.equal(await nRows(name("clip.mp4")), 0, "the new video created by the failed request is removed");
});

test("B1: removeCreatedMedia keeps anything that is referenced (cover, album, body) and removes only unused rows and their assets", { skip: SKIP }, async () => {
  const [u1, u2, u3, orphan] = await Promise.all([1, 2, 3, 4].map(async (i) => (await media.storeBuffer(await newCleanJpeg(100 + i), name(`rm-${i}.jpg`))).media));
  const cover = await F.article({ coverId: u1.id, tr: [{ lang: "uz", title: `rm cover ${RUN}`, slug: `rm-cover-${RUN}` }] });
  const album = await F.article({ images: [{ mediaId: u2.id, position: 0 }], tr: [{ lang: "uz", title: `rm album ${RUN}`, slug: `rm-album-${RUN}` }] });
  const body = await F.article({ tr: [{ lang: "uz", title: `rm body ${RUN}`, slug: `rm-body-${RUN}`, blocks: { type: "doc", content: [{ type: "image", attrs: { src: u3.path } }] } }] });
  articleIds.push(cover.id, album.id, body.id);
  const r = await media.removeCreatedMedia([u1.id, u2.id, u3.id, orphan.id, orphan.id]);
  assert.deepEqual(r.kept.sort(), [u1.id, u2.id, u3.id].sort()); assert.deepEqual(r.removed, [orphan.id]);
  assert.equal((await F.art(cover.id))!.coverId, u1.id, "cover not nulled by a delete");
  for (const m of [u1, u2, u3]) assert.ok(await hasAsset(m.id), "kept files are still in Cloudinary"); assert.equal(cld.byUrl(orphan.path), null, "the unused one is deleted from Cloudinary");
  assert.deepEqual(await media.removeCreatedMedia([]), { removed: [], kept: [] });
});

test("B1: the bot contract is unchanged: 201 for a new post, 200 + duplicate for a repeat, an existing picture is reused (not duplicated)", { skip: SKIP }, async () => {
  const pre = await newCleanJpeg(21), preRow = (await media.storeBuffer(pre, name("reuse.jpg"))).media, mediaBefore = await db.count(sql`SELECT count(*) FROM "Media"`), assetsBefore = cld.assets.size;
  const fresh = await newCleanJpeg(22);
  const ok = await post([{ buf: pre, name: name("r1.jpg") }, { buf: fresh, name: name("r2.jpg") }], {}, `${RUN}-same-key`);
  const j = await ok.json(); assert.equal(ok.status, 201); assert.equal(j.ok, true); assert.equal(j.status, "PUBLISHED"); assert.equal(j.images, 2); articleIds.push(j.articleId);
  assert.equal(await db.count(sql`SELECT count(*) FROM "Media"`), mediaBefore + 1, "only the new picture was added"); assert.equal(cld.assets.size, assetsBefore + 1);
  const imgs = await db.rows<{ mediaId: number }>(sql`SELECT "mediaId" FROM "ArticleImage" WHERE "articleId" = ${j.articleId}`);
  assert.ok(imgs.some((i) => i.mediaId === preRow.id), "the existing picture is linked");
  const again = await post([{ buf: pre, name: name("r1.jpg") }, { buf: fresh, name: name("r2.jpg") }], {}, `${RUN}-same-key`);
  assert.equal(again.status, 200); assert.equal((await again.json()).duplicate, true);
});

test("bot: a published post is live at once (no approval step), has uz text, album, cover from the first picture, Telegram marker and log entry", { skip: SKIP }, async () => {
  const res = await post([{ buf: await newCleanJpeg(201), name: name("bot-1.jpg") }, { buf: await newCleanJpeg(202), name: name("bot-2.jpg") }], { tags: "nonexistent-tag" }), j = await res.json();
  assert.equal(res.status, 201); articleIds.push(j.articleId);
  const a = (await F.art(j.articleId))!, m1 = (await byName(name("bot-1.jpg")))!;
  assert.equal(a.status, "PUBLISHED"); assert.ok(a.publishedAt && a.publishedAt <= new Date()); assert.equal(a.coverId, m1.id, "cover = first picture");
  const t = (await F.trs(j.articleId))[0]; assert.equal(t.lang, "uz"); assert.equal(t.status, "PUBLISHED");
  assert.deepEqual((await db.rows<{ position: number }>(sql`SELECT "position" FROM "ArticleImage" WHERE "articleId" = ${j.articleId} ORDER BY "position"`)).map((x) => x.position), [0, 1]);
  const tg = await db.one<{ status: string; telegramUserId: string }>(sql`SELECT * FROM "TelegramSubmission" WHERE "articleId" = ${j.articleId}`); assert.deepEqual([tg.status, tg.telegramUserId], ["PUBLISHED", TG]);
  assert.equal(await db.count(sql`SELECT count(*) FROM "Activity" WHERE "articleId" = ${j.articleId} AND "action" LIKE 'Telegram post published%'`), 1);
  // it is public: the home-page query sees it
  const Q = await import("../src/lib/queries"); assert.ok((await Q.listArticles("uz", Q.ALL, { page: 1, take: 100 })).items.some((x) => x.id === j.articleId), "visible on the public site");
  // auth is still enforced
  const noAuth = await bot.POST(new NextRequest("http://localhost/api/bot/posts", { method: "POST", body: new FormData(), headers: { "x-forwarded-for": "10.77.0.1" } })); assert.equal(noAuth.status, 401);
});

// ---------------- X1 ----------------
test("X1: JPEG, PNG and WebP are stored WITHOUT GPS / EXIF / device data, and the stored picture opens", { skip: SKIP }, async () => {
  for (const [label, orig, mime] of [["jpg", await jpegWithGps(31), "image/jpeg"], ["png", await pngWithGps(32), "image/png"], ["webp", await webpWithGps(33), "image/webp"]] as const) {
    assert.ok(hasSecret(orig).length > 0, "the upload really carries metadata");
    const { media: m, reused } = await media.storeBuffer(orig, name(`gps-${label}`));
    assert.equal(reused, false); assert.equal(m.mime, mime); assert.equal(m.kind, "IMAGE");
    const stored = await bytesOf(m.id);
    assert.deepEqual(hasSecret(stored), [], `${label}: no device / owner / tool strings in what Cloudinary receives`);
    assert.deepEqual(metadataContainers(stored, mime), [], `${label}: no EXIF / XMP / text containers`);
    const meta = await sharp(stored).metadata(); assert.ok(!meta.exif && !meta.xmp, `${label}: no EXIF`); assert.deepEqual([meta.width, meta.height], [96, 64]); assert.equal(m.width, 96); assert.equal(m.height, 64);
    assert.equal(m.size, stored.length); assert.equal(m.sha256, sha(stored), "hash describes the stored (clean) bytes");
    assert.ok((await sharp(stored).stats()).channels.length >= 3, `${label}: the stored file decodes`);
  }
});

test("X1: the same photo uploaded twice is stored once; PDF and video are stored byte for byte", { skip: SKIP }, async () => {
  const orig = await jpegWithGps(41), first = await media.storeBuffer(orig, name("dup-1.jpg")), second = await media.storeBuffer(orig, name("dup-2.jpg"));
  assert.equal(first.reused, false); assert.equal(second.reused, true); assert.equal(second.media.id, first.media.id);
  const pdf = await media.storeBuffer(Buffer.concat([PDF, Buffer.from(RUN)]), name("doc.pdf")), mp4 = await media.storeBuffer(Buffer.concat([MP4, Buffer.from(RUN)]), name("clip2.mp4"));
  assert.equal(pdf.media.kind, "DOCUMENT"); assert.equal(mp4.media.kind, "VIDEO");
  assert.equal(Buffer.compare(await bytesOf(pdf.media.id), Buffer.concat([PDF, Buffer.from(RUN)])), 0, "PDF untouched");
  assert.equal(Buffer.compare(await bytesOf(mp4.media.id), Buffer.concat([MP4, Buffer.from(RUN)])), 0, "video untouched");
  assert.equal(pdf.media.sha256, sha(Buffer.concat([PDF, Buffer.from(RUN)])));
});

test("X1: files whose real type does not match are still refused, before anything is uploaded", { skip: SKIP }, async () => {
  const up = cld.stats.uploads;
  await assert.rejects(() => media.storeBuffer(Buffer.from("just text"), "a.jpg"), /unsupported_type/);
  const cut = (await jpegWithGps(51)).subarray(0, 200);
  await assert.rejects(() => media.storeBuffer(cut, "cut.jpg"), /unsupported_type/);
  await assert.rejects(() => media.storeBuffer(Buffer.alloc(0), "empty.jpg"), /unsupported_type|empty_file/);
  assert.equal(cld.stats.uploads, up, "nothing reached Cloudinary");
});

test("X1: a photo with GPS sent through the Telegram bot is stored clean", { skip: SKIP }, async () => {
  const res = await post([{ buf: await jpegWithGps(61), name: name("tg-gps.jpg") }]), j = await res.json();
  assert.equal(res.status, 201); articleIds.push(j.articleId);
  assert.deepEqual(hasSecret(await bytesOf((await byName(name("tg-gps.jpg")))!.id)), []);
});

// ---------------- one-off migration PostgreSQL -> Cloudinary ----------------
test("migration script: dry run changes nothing; --apply moves files to Cloudinary, cleans metadata, rewrites links, keeps the originals; re-runs and bad rows are handled", { skip: SKIP }, async () => {
  const run = promisify(execFile);
  const script = async (...args: string[]) => { try { const r = await run(process.execPath, [...process.execArgv, "scripts/migrate-media.ts", ...args], { env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL!, CLOUDINARY_URL: cld.cloudinaryUrl }, encoding: "utf8" }); return { code: 0, out: r.stdout + r.stderr }; } catch (e) { const x = e as { code: number; stdout: string; stderr: string }; return { code: x.code, out: `${x.stdout}${x.stderr}` }; } };
  const mk = (label: string, buf: Buffer, mime: string, kind: "IMAGE" | "VIDEO" | "DOCUMENT", ext: string, shaOverride?: string) => F.legacyMedia({ filename: name(label), buf, mime, kind, ext, sha256: shaOverride ?? sha(buf) });
  const gps = await jpegWithGps(71), gpsPng = await pngWithGps(73), cleanOne = await newCleanJpeg(72), pdfB = Buffer.concat([PDF, Buffer.from(`${RUN}L`)]), mp4B = Buffer.concat([MP4, Buffer.from(`${RUN}L`)]);
  const g1 = await mk("legacy-gps.jpg", gps, "image/jpeg", "IMAGE", "jpg"), g2 = await mk("legacy-gps.png", gpsPng, "image/png", "IMAGE", "png"), c1 = await mk("legacy-clean.jpg", cleanOne, "image/jpeg", "IMAGE", "jpg");
  const pdf = await mk("legacy.pdf", pdfB, "application/pdf", "DOCUMENT", "pdf"), vid = await mk("legacy.mp4", mp4B, "video/mp4", "VIDEO", "mp4");
  const bad = await mk("legacy-corrupt.jpg", cleanOne, "image/jpeg", "IMAGE", "jpg", "0".repeat(64)); // recorded hash does not match the stored bytes
  const nosrc = await db.one<{ id: number; path: string }>(sql`INSERT INTO "Media" ("publicId", "path", "kind", "mime", "size", "filename") VALUES (${crypto.randomUUID()}, '/uploads/gone.jpg', 'IMAGE', 'image/jpeg', 10, ${name("legacy-nosrc.jpg")}) RETURNING *`);
  const other = await articleUsing(g1);
  const site = await db.one<{ key: string }>(sql`INSERT INTO "PlatformSetting" ("key", "value") VALUES (${`${RUN}-site`}, ${sql.json({ logo: g1.path, name: "x" })}) RETURNING "key"`);
  const snapshot = async () => JSON.stringify(await db.rows(sql`SELECT "id", "path", "cloudinaryPublicId", "sha256", "size" FROM "Media" WHERE "id" = ANY(${sql.ints([g1.id, g2.id, c1.id, pdf.id, vid.id, bad.id, nosrc.id])}) ORDER BY "id"`));
  const orig = async (id: number) => Buffer.from((await db.one<{ data: Buffer }>(sql`SELECT "data" FROM "MediaFile" WHERE "mediaId" = ${id}`)).data);
  const ids = [g1, g2, c1, pdf, vid, bad, nosrc];
  const each = async (...flags: string[]) => { const rs = []; for (const m of ids) rs.push(await script(`--id=${m.id}`, ...flags)); return rs; };

  const before = await snapshot(), up0 = cld.stats.uploads;
  const dry = await each(); assert.ok(dry.every((r, i) => r.code === 0 || ids[i] === bad), dry.map((r) => r.out).join("\n")); assert.match(dry[0].out, /DRY RUN/); assert.match(dry[0].out, /would clean/);
  assert.equal(await snapshot(), before, "dry run wrote nothing"); assert.equal(cld.stats.uploads, up0, "dry run uploaded nothing");

  const rs = await each("--apply");
  for (const [i, m] of ids.entries()) if (m !== bad) assert.equal(rs[i].code, 0, `#${m.id}: ${rs[i].out}`);
  // the corrupt one: refused, not uploaded, untouched
  assert.equal(rs[5].code, 1); assert.match(rs[5].out, /do not match the recorded sha256/); const badNow = await row(bad.id); assert.equal(badNow.cloudinaryPublicId, null); assert.equal(badNow.path, bad.path);
  // no source: skipped, untouched
  assert.match(rs[6].out, /no stored bytes/); assert.equal((await row(nosrc.id)).cloudinaryPublicId, null);

  // GPS pictures: cleaned on the way, row switched over, links preserved
  for (const [m, mime] of [[g1, "image/jpeg"], [g2, "image/png"]] as const) {
    const r = await row(m.id), b = await bytesOf(m.id);
    assert.match(r.path, /^https:\/\/res\.cloudinary\.com\/testcloud\/image\/upload\/v1\/antikorr\//); assert.equal(r.cloudinaryPublicId, `antikorr/${m.publicId}`); assert.equal(r.resourceType, "image");
    assert.deepEqual(hasSecret(b), []); assert.deepEqual(metadataContainers(b, mime), []); assert.equal(r.size, b.length); assert.equal(r.sha256, sha(b)); assert.deepEqual([r.width, r.height], [96, 64]);
    assert.ok(hasSecret(await orig(m.id)).length > 0, "the ORIGINAL bytes are still in MediaFile (your backup)");
  }
  const g1n = await row(g1.id), o = (await F.art(other.id))!, trs = await F.trs(other.id);
  assert.equal(o.coverId, g1.id, "cover link intact"); assert.equal(await db.count(sql`SELECT count(*) FROM "ArticleImage" WHERE "articleId" = ${other.id} AND "mediaId" = ${g1.id}`), 1, "album link intact");
  assert.ok(JSON.stringify(trs[0].blocks).includes(g1n.path) && !JSON.stringify(trs[0].blocks).includes(g1.path), "article body now points at the Cloudinary URL");
  assert.deepEqual((await db.one<{ value: { logo: string } }>(sql`SELECT "value" FROM "PlatformSetting" WHERE "key" = ${site.key}`)).value.logo, g1n.path, "site settings rewritten too");
  assert.equal(await db.count(sql`SELECT count(*) FROM "Article" WHERE "id" = ${other.id} AND "coverId" = ${g1.id}`), 1);
  // untouched bytes for pictures without metadata, PDF and video; right resource types
  assert.equal(Buffer.compare(await bytesOf(c1.id), cleanOne), 0, "a clean picture is not re-encoded"); assert.equal((await row(c1.id)).sha256, sha(cleanOne));
  assert.equal(Buffer.compare(await bytesOf(pdf.id), pdfB), 0, "PDF byte for byte"); assert.equal((await row(pdf.id)).resourceType, "raw"); assert.match((await row(pdf.id)).cloudinaryPublicId!, /\.pdf$/);
  assert.equal(Buffer.compare(await bytesOf(vid.id), mp4B), 0, "video byte for byte"); assert.equal((await row(vid.id)).resourceType, "video");
  // MediaFile is never touched or deleted by the migration
  assert.equal(await db.count(sql`SELECT count(*) FROM "MediaFile" WHERE "mediaId" = ANY(${sql.ints([g1.id, g2.id, c1.id, pdf.id, vid.id])})`), 5);
  // the old public URL keeps working: redirect to the new one
  const old = await legacyGet(g1.publicId, "jpg"); assert.equal(old.status, 308); assert.equal(old.headers.get("location"), g1n.path);

  // idempotent: a second run has nothing left to do for the migrated rows and changes nothing
  const snap2 = await snapshot(), up1 = cld.stats.uploads; const again = await script(`--id=${g1.id}`, "--apply"); assert.equal(again.code, 0); assert.match(again.out, /0 file\(s\) looked at/);
  assert.equal(await snapshot(), snap2); assert.equal(cld.stats.uploads, up1);
  // verify reports what is still outstanding (the corrupt and the source-less row) and fails
  const v = await script("--verify", `--id=${g1.id}`); assert.equal(v.code, 1); assert.match(v.out, /FAIL \d+ file\(s\) not on Cloudinary yet/);
  void site;
});

test("migration script: a Cloudinary outage mid-run leaves rows untouched and a later run finishes the job", { skip: SKIP }, async () => {
  const run = promisify(execFile), buf = await newCleanJpeg(980);
  const m = await F.legacyMedia({ filename: name("outage.jpg"), buf, mime: "image/jpeg", kind: "IMAGE", ext: "jpg", sha256: sha(buf) });
  const go = async () => { try { const r = await run(process.execPath, [...process.execArgv, "scripts/migrate-media.ts", `--id=${m.id}`, "--apply"], { env: { ...process.env, CLOUDINARY_URL: cld.cloudinaryUrl }, encoding: "utf8" }); return { code: 0, out: r.stdout + r.stderr }; } catch (e) { const x = e as { code: number; stdout: string; stderr: string }; return { code: x.code, out: `${x.stdout}${x.stderr}` }; } };
  cld.failNextUploads(1); const r1 = await go(); assert.equal(r1.code, 1); assert.match(r1.out, /FAILED/); assert.equal((await row(m.id)).cloudinaryPublicId, null); assert.equal((await row(m.id)).path, m.path, "row untouched");
  const r2 = await go(); assert.equal(r2.code, 0, r2.out); assert.ok((await row(m.id)).cloudinaryPublicId);
});
