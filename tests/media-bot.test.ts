import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { mkdtempSync, existsSync, readFileSync, readdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { SKIP, RUN } from "./_db";
import { jpegWithGps, pngWithGps, webpWithGps, hasSecret, PDF, MP4, raw } from "./_fixtures";
import sharp from "sharp";
import { metadataContainers } from "../src/lib/image-clean";

// B1 (Telegram bot must never delete media that existed before the request) and X1 (EXIF / GPS never reach the database).
// Runs against TEST_DATABASE_URL only.
type Db = typeof import("../src/lib/db")["db"];
let db: Db, media: typeof import("../src/lib/media"), bot: typeof import("../src/app/api/bot/posts/route"), serve: typeof import("../src/app/api/media/[file]/route");
let NextRequest: typeof import("next/server").NextRequest;
const SECRET = `s-${RUN}`, TG = "424242", name = (s: string) => `${RUN}-${s}`;
const articleIds: number[] = [];
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const bytesOf = async (id: number) => Buffer.from((await db.mediaFile.findUniqueOrThrow({ where: { mediaId: id } })).data);
let seq = 0;
const post = (files: { buf: Buffer; name: string; type?: string }[], extra: Record<string, string> = {}, key?: string) => {
  const f = new FormData(); f.set("title", `Title ${RUN} ${seq}`); f.set("text", `Body ${RUN} ${seq}`);
  for (const x of files) f.append("images", new File([new Uint8Array(x.buf)], x.name, { type: x.type ?? "image/jpeg" }));
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return bot.POST(new NextRequest("http://localhost/api/bot/posts", { method: "POST", body: f, headers: { authorization: `Bearer ${SECRET}`, "x-telegram-user-id": TG, "x-forwarded-for": `10.9.${seq >> 8}.${seq++ & 255}`, "idempotency-key": key ?? `${RUN}-${seq}` } }));
};
const newCleanJpeg = (seed: number) => { const r = raw(40, 30, 3, seed); return sharp(r.data, { raw: r.info }).jpeg({ quality: 90 }).toBuffer(); };

before(async () => {
  if (SKIP) return;
  process.env.BOT_API_SECRET = SECRET; process.env.TELEGRAM_ADMIN_IDS = TG;
  ({ db } = await import("../src/lib/db")); media = await import("../src/lib/media"); bot = await import("../src/app/api/bot/posts/route"); serve = await import("../src/app/api/media/[file]/route");
  ({ NextRequest } = await import("next/server"));
});
after(async () => {
  if (SKIP) return;
  await db.article.deleteMany({ where: { id: { in: articleIds } } });
  await db.article.deleteMany({ where: { translations: { some: { title: { contains: RUN } } } } });
  await db.media.deleteMany({ where: { filename: { startsWith: RUN } } }); // cascades the stored bytes
  await db.$disconnect();
});

/** An article that uses a picture as cover, album item and inside its body: three kinds of "other article references this file". */
async function articleUsing(m: { id: number; path: string }) {
  const a = await db.article.create({ data: { status: "PUBLISHED", publishedAt: new Date(), coverId: m.id, images: { create: [{ mediaId: m.id, position: 0 }] },
    translations: { create: { lang: "uz", title: `Other article ${RUN}`, slug: `other-${RUN}-${m.id}`, blocks: { type: "doc", content: [{ type: "image", attrs: { src: m.path } }] } } } } });
  articleIds.push(a.id); return a;
}

// ---------------- B1 ----------------
test("B1: a failing request never deletes a picture that existed before it, nor other articles' links to it", { skip: SKIP }, async () => {
  const preBytes = await newCleanJpeg(1), usedBytes = await newCleanJpeg(2);
  const pre = (await media.storeBuffer(preBytes, name("pre.jpg"))).media;           // exists, referenced by nobody (what the old code would have deleted)
  const used = (await media.storeBuffer(usedBytes, name("used.jpg"))).media;        // exists and is used by another article
  const other = await articleUsing(used);
  const fresh = await newCleanJpeg(3); // bytes the database has never seen
  const articlesBefore = await db.article.count();

  const res = await post([{ buf: preBytes, name: name("resend-pre.jpg") }, { buf: usedBytes, name: name("resend-used.jpg") }, { buf: fresh, name: name("fresh.jpg") }, { buf: Buffer.from("definitely not a picture"), name: name("broken.jpg") }]);
  assert.equal(res.status, 422, "the request fails because of the broken file");

  assert.ok(await db.media.findUnique({ where: { id: pre.id } }), "pre-existing unused picture survives");
  assert.equal(sha(await bytesOf(pre.id)), pre.sha256, "its bytes are still stored, unchanged");
  assert.ok(await db.media.findUnique({ where: { id: used.id } }), "pre-existing used picture survives");
  const o = await db.article.findUniqueOrThrow({ where: { id: other.id }, include: { images: true, translations: true } });
  assert.equal(o.coverId, used.id, "cover link intact"); assert.equal(o.images.length, 1, "album link intact");
  assert.ok(JSON.stringify(o.translations[0].blocks).includes(used.path), "body link intact");
  const served = await serve.GET(new NextRequest(`http://localhost${used.path}`), { params: Promise.resolve({ file: used.path.split("/").pop()! }) });
  assert.equal(served.status, 200, "the other article's picture still opens");
  assert.equal(await db.article.count(), articlesBefore, "no article was created");
  assert.equal(await db.media.count({ where: { filename: name("fresh.jpg") } }), 0, "the picture the failed request created is gone");

});

test("B1: files that THIS request created and nobody uses are cleaned up after a failure", { skip: SKIP }, async () => {
  const a = await newCleanJpeg(11), b = await newCleanJpeg(12);
  const res = await post([{ buf: a, name: name("new-a.jpg") }, { buf: b, name: name("new-b.jpg") }, { buf: Buffer.from("broken"), name: name("broken2.jpg") }]);
  assert.equal(res.status, 422);
  assert.equal(await db.media.count({ where: { filename: { in: [name("new-a.jpg"), name("new-b.jpg")] } } }), 0, "rows removed");
  assert.equal(await db.mediaFile.count({ where: { media: { filename: { in: [name("new-a.jpg"), name("new-b.jpg")] } } } }), 0, "stored bytes removed with them");
});

test("B1: a non-image sent as a picture fails and is cleaned if it was new, kept if it already existed", { skip: SKIP }, async () => {
  const preDoc = (await media.storeBuffer(PDF, name("pre.pdf"))).media;
  const res = await post([{ buf: PDF, name: name("again.pdf"), type: "application/pdf" }]);
  assert.equal(res.status, 422);
  assert.ok(await db.media.findUnique({ where: { id: preDoc.id } }), "the existing PDF is not deleted");
  const video = Buffer.concat([MP4, Buffer.from(RUN)]); // new bytes
  assert.equal((await post([{ buf: video, name: name("clip.mp4"), type: "video/mp4" }])).status, 422);
  assert.equal(await db.media.count({ where: { filename: name("clip.mp4") } }), 0, "the new video created by the failed request is removed");
});

test("B1: removeCreatedMedia keeps anything that is referenced (cover, album, body) and removes only unused rows", { skip: SKIP }, async () => {
  const [u1, u2, u3, orphan] = await Promise.all([1, 2, 3, 4].map(async (i) => (await media.storeBuffer(await newCleanJpeg(100 + i), name(`rm-${i}.jpg`))).media));
  const cover = await db.article.create({ data: { status: "DRAFT", coverId: u1.id, translations: { create: { lang: "uz", title: `rm cover ${RUN}`, slug: `rm-cover-${RUN}`, blocks: { type: "doc", content: [] } } } } });
  const album = await db.article.create({ data: { status: "DRAFT", images: { create: [{ mediaId: u2.id, position: 0 }] }, translations: { create: { lang: "uz", title: `rm album ${RUN}`, slug: `rm-album-${RUN}`, blocks: { type: "doc", content: [] } } } } });
  const body = await db.article.create({ data: { status: "DRAFT", translations: { create: { lang: "uz", title: `rm body ${RUN}`, slug: `rm-body-${RUN}`, blocks: { type: "doc", content: [{ type: "image", attrs: { src: u3.path } }] } } } } });
  articleIds.push(cover.id, album.id, body.id);
  const r = await media.removeCreatedMedia([u1.id, u2.id, u3.id, orphan.id, orphan.id]);
  assert.deepEqual(r.kept.sort(), [u1.id, u2.id, u3.id].sort()); assert.deepEqual(r.removed, [orphan.id]);
  assert.equal((await db.article.findUniqueOrThrow({ where: { id: cover.id } })).coverId, u1.id, "cover not nulled by a delete");
  assert.deepEqual(await media.removeCreatedMedia([]), { removed: [], kept: [] });
});

test("B1: the bot contract is unchanged: 201 for a new post, 200 + duplicate for a repeat, an existing picture is reused (not duplicated)", { skip: SKIP }, async () => {
  const pre = await newCleanJpeg(21), preRow = (await media.storeBuffer(pre, name("reuse.jpg"))).media, mediaBefore = await db.media.count();
  const fresh = await newCleanJpeg(22);
  const ok = await post([{ buf: pre, name: name("r1.jpg") }, { buf: fresh, name: name("r2.jpg") }], {}, `${RUN}-same-key`);
  const j = await ok.json(); assert.equal(ok.status, 201); assert.equal(j.ok, true); assert.equal(j.status, "PUBLISHED"); assert.equal(j.images, 2); articleIds.push(j.articleId);
  assert.equal(await db.media.count(), mediaBefore + 1, "only the new picture was added");
  const art = await db.article.findUniqueOrThrow({ where: { id: j.articleId }, include: { images: true } });
  assert.ok(art.images.some((i) => i.mediaId === preRow.id), "the existing picture is linked");
  const again = await post([{ buf: pre, name: name("r1.jpg") }, { buf: fresh, name: name("r2.jpg") }], {}, `${RUN}-same-key`);
  assert.equal(again.status, 200); assert.equal((await again.json()).duplicate, true);
  await db.media.deleteMany({ where: { filename: { startsWith: RUN } } }).catch(() => {});
});

// ---------------- X1 ----------------
test("X1: JPEG, PNG and WebP are stored WITHOUT GPS / EXIF / device data, and the stored picture opens", { skip: SKIP }, async () => {
  for (const [label, orig, mime] of [["jpg", await jpegWithGps(31), "image/jpeg"], ["png", await pngWithGps(32), "image/png"], ["webp", await webpWithGps(33), "image/webp"]] as const) {
    assert.ok(hasSecret(orig).length > 0, "the upload really carries metadata");
    const { media: m, reused } = await media.storeBuffer(orig, name(`gps-${label}`));
    assert.equal(reused, false); assert.equal(m.mime, mime); assert.equal(m.kind, "IMAGE");
    const stored = await bytesOf(m.id);
    assert.deepEqual(hasSecret(stored), [], `${label}: no device / owner / tool strings in the database`);
    assert.deepEqual(metadataContainers(stored, mime), [], `${label}: no EXIF / XMP / text containers`);
    const meta = await sharp(stored).metadata(); assert.ok(!meta.exif && !meta.xmp, `${label}: no EXIF`); assert.deepEqual([meta.width, meta.height], [96, 64]); assert.equal(m.width, 96); assert.equal(m.height, 64);
    assert.equal(m.size, stored.length); assert.equal(m.sha256, sha(stored), "hash describes the stored (clean) bytes");
    const res = await serve.GET(new NextRequest(`http://localhost${m.path}`), { params: Promise.resolve({ file: m.path.split("/").pop()! }) });
    assert.equal(res.status, 200); assert.equal(res.headers.get("content-type"), mime);
    const served = Buffer.from(await res.arrayBuffer()); assert.equal(Buffer.compare(served, stored), 0, "the public URL serves the clean file"); assert.deepEqual(hasSecret(served), []);
    assert.ok((await sharp(served).stats()).channels.length >= 3, `${label}: the served file decodes`);
  }
});

test("X1: the same photo uploaded twice is stored once; PDF and video are stored byte for byte as before", { skip: SKIP }, async () => {
  const orig = await jpegWithGps(41), first = await media.storeBuffer(orig, name("dup-1.jpg")), second = await media.storeBuffer(orig, name("dup-2.jpg"));
  assert.equal(first.reused, false); assert.equal(second.reused, true); assert.equal(second.media.id, first.media.id);
  const pdf = await media.storeBuffer(Buffer.concat([PDF, Buffer.from(RUN)]), name("doc.pdf")), mp4 = await media.storeBuffer(Buffer.concat([MP4, Buffer.from(RUN)]), name("clip2.mp4"));
  assert.equal(pdf.media.kind, "DOCUMENT"); assert.equal(mp4.media.kind, "VIDEO");
  assert.equal(Buffer.compare(await bytesOf(pdf.media.id), Buffer.concat([PDF, Buffer.from(RUN)])), 0, "PDF untouched");
  assert.equal(Buffer.compare(await bytesOf(mp4.media.id), Buffer.concat([MP4, Buffer.from(RUN)])), 0, "video untouched");
  assert.equal(pdf.media.sha256, sha(Buffer.concat([PDF, Buffer.from(RUN)])));
});

test("X1: files whose real type does not match are still refused (PDF / text / corrupt picture)", { skip: SKIP }, async () => {
  await assert.rejects(() => media.storeBuffer(Buffer.from("just text"), "a.jpg"), /unsupported_type/);
  const cut = (await jpegWithGps(51)).subarray(0, 200);
  await assert.rejects(() => media.storeBuffer(cut, "cut.jpg"), /unsupported_type/);
  await assert.rejects(() => media.storeBuffer(Buffer.alloc(0), "empty.jpg"), /unsupported_type|empty_file/);
});

test("X1: a photo with GPS sent through the Telegram bot is stored clean", { skip: SKIP }, async () => {
  const res = await post([{ buf: await jpegWithGps(61), name: name("tg-gps.jpg") }]), j = await res.json();
  assert.equal(res.status, 201); articleIds.push(j.articleId);
  const m = await db.media.findFirstOrThrow({ where: { filename: name("tg-gps.jpg") } });
  assert.deepEqual(hasSecret(await bytesOf(m.id)), []);
});

test("X1 legacy script: dry run changes nothing, --apply needs a backup choice, a backed-up apply cleans only pictures with metadata and keeps every link", { skip: SKIP }, async () => {
  // rows as they were stored before the fix: original bytes, with GPS
  const mk = async (label: string, buf: Buffer, mime: string, kind: "IMAGE" | "VIDEO" | "DOCUMENT", ext: string) => {
    const publicId = crypto.randomUUID();
    return db.media.create({ data: { publicId, path: `/api/media/${publicId}.${ext}`, kind, mime, size: buf.length, sha256: sha(buf), filename: name(label), file: { create: { data: buf as unknown as Uint8Array<ArrayBuffer> } } } });
  };
  const gps = await jpegWithGps(71), cleanOne = await newCleanJpeg(72), gpsPng = await pngWithGps(73);
  const g1 = await mk("legacy-gps.jpg", gps, "image/jpeg", "IMAGE", "jpg"), g2 = await mk("legacy-gps.png", gpsPng, "image/png", "IMAGE", "png"), c1 = await mk("legacy-clean.jpg", cleanOne, "image/jpeg", "IMAGE", "jpg");
  const pdf = await mk("legacy.pdf", Buffer.concat([PDF, Buffer.from(`${RUN}L`)]), "application/pdf", "DOCUMENT", "pdf");
  const other = await articleUsing(g1);
  const script = (...args: string[]) => { try { return { code: 0, out: execFileSync(process.execPath, [...process.execArgv, "prisma/sanitize-media.ts", ...args], { env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: `${x.stdout}${x.stderr}` }; } };
  const snapshot = async () => (await Promise.all([g1, g2, c1, pdf].map(async (m) => [m.id, sha(await bytesOf(m.id))]))).join("|");
  const before = await snapshot();

  const dry = script("--id=" + g1.id); // dry run, one picture
  assert.equal(dry.code, 0, dry.out); assert.match(dry.out, /would clean/); assert.equal(await snapshot(), before, "dry run wrote nothing");
  const refused = script("--apply", "--id=" + g1.id);
  assert.equal(refused.code, 2); assert.equal(await snapshot(), before, "no backup choice: nothing modified");

  const dir = mkdtempSync(path.join(tmpdir(), "media-backup-"));
  try {
    for (const m of [g1, g2, c1, pdf]) { const r = script("--apply", `--backup-dir=${dir}`, "--id=" + m.id); assert.equal(r.code, 0, r.out); }
    const after1 = await db.media.findUniqueOrThrow({ where: { id: g1.id } }), after2 = await db.media.findUniqueOrThrow({ where: { id: g2.id } });
    for (const [row, mime] of [[after1, "image/jpeg"], [after2, "image/png"]] as const) {
      const b = await bytesOf(row.id); assert.deepEqual(hasSecret(b), []); assert.deepEqual(metadataContainers(b, mime), []);
      assert.equal(row.size, b.length); assert.equal(row.sha256, sha(b)); assert.deepEqual([row.width, row.height], [96, 64]);
    }
    assert.equal(after1.path, g1.path); assert.equal(after1.publicId, g1.publicId); assert.equal(after2.path, g2.path); // URLs unchanged
    const o = await db.article.findUniqueOrThrow({ where: { id: other.id }, include: { images: true, translations: true } });
    assert.equal(o.coverId, g1.id); assert.equal(o.images[0].mediaId, g1.id); assert.ok(JSON.stringify(o.translations[0].blocks).includes(g1.path), "article links untouched");
    assert.equal(sha(await bytesOf(c1.id)), sha(cleanOne), "a picture without metadata is not re-encoded");
    assert.equal(sha(await bytesOf(pdf.id)), pdf.sha256, "PDF untouched");
    const backups = readdirSync(dir); assert.equal(backups.length, 2, "only the pictures that were changed are backed up");
    const b1 = backups.find((f) => f.startsWith(`${g1.id}-`))!; assert.equal(Buffer.compare(readFileSync(path.join(dir, b1)), gps), 0, "the backup is the exact original");
    const again = script("--apply", `--backup-dir=${dir}`, "--id=" + g1.id); assert.equal(again.code, 0); assert.match(again.out, /0 with metadata/, "safe to run again");
    assert.ok(existsSync(dir));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
