// Copies the files that still live in PostgreSQL ("MediaFile".data) to Cloudinary and switches their rows over. Nothing is ever deleted.
//
//   npm run media:migrate                      DRY RUN (default): reads, reports, uploads NOTHING, writes NOTHING
//   npm run media:migrate -- --apply           uploads every file that is not on Cloudinary yet
//   npm run media:migrate -- --apply --limit=20 --id=123      (only that many / only that file)
//   npm run media:migrate -- --verify          checks the result (database consistency + every Cloudinary URL answers with the right size)
//
// For each Media row without "cloudinaryPublicId":
//   1. take the bytes from "MediaFile" (or, for very old rows that still point to an external https URL, download them from there);
//   2. check them against the stored sha256 (a mismatch is reported and the file is skipped, never uploaded blindly);
//   3. pictures that still carry EXIF / GPS / device metadata are cleaned first (what the old `media:sanitize` did); the ORIGINAL bytes stay in "MediaFile";
//   4. upload to Cloudinary as antikorr/<publicId> (never overwriting; a re-run after a crash finds the asset and carries on);
//   5. in ONE transaction: "Media"."path" := the Cloudinary URL, "cloudinaryPublicId" / "resourceType" saved, and the old /api/media/... URL is replaced
//      inside article bodies and site settings, so content shows the new URL.
// Kept on purpose: the "MediaFile" rows (your backup until you decide to drop them) and the old /api/media/<uuid>.<ext> URLs (they redirect to Cloudinary).
// Safe to run repeatedly and to stop at any time (Ctrl+C): every file is its own unit.
import "./load-env";
import { createHash } from "crypto";
import { db, sql } from "../src/lib/db";
import { ALLOWED, sniff, imageSize } from "../src/lib/media";
import { cleanImage, needsCleaning, metadataContainers, type ImageMime } from "../src/lib/image-clean";
import { assetId, isConfigured, uploadBuffer } from "../src/lib/cloudinary";
import type { Media } from "../src/lib/types";

const arg = (n: string) => process.argv.find((a) => a === `--${n}` || a.startsWith(`--${n}=`))?.split("=")[1] ?? (process.argv.includes(`--${n}`) ? "1" : undefined);
const APPLY = process.argv.includes("--apply"), VERIFY = process.argv.includes("--verify");
const ONLY = arg("id") ? Number(arg("id")) : null, LIMIT = arg("limit") ? Number(arg("limit")) : Infinity;
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

async function verify() {
  let bad = 0;
  const say = (ok: boolean, msg: string) => { console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); if (!ok) bad++; };
  const left = await db.count(sql`SELECT count(*) FROM "Media" WHERE "cloudinaryPublicId" IS NULL`);
  say(left === 0, `${left} file(s) not on Cloudinary yet`);
  say((await db.count(sql`SELECT count(*) FROM "Media" WHERE "cloudinaryPublicId" IS NOT NULL AND "path" NOT LIKE 'https://%'`)) === 0, "every migrated row has an https URL in path");
  const stale = await db.rows<{ id: number; path: string }>(sql`SELECT m."id", m."path" FROM "Media" m WHERE m."cloudinaryPublicId" IS NOT NULL AND EXISTS (SELECT 1 FROM "Translation" t WHERE strpos(t."blocks"::text, '/api/media/' || m."publicId") > 0) LIMIT 20`);
  say(!stale.length, `${stale.length} migrated file(s) are still referenced by their OLD url in article bodies${stale.length ? `: #${stale.map((s) => s.id).join(", #")}` : ""}`);
  const rows = await db.rows<Media>(sql`SELECT * FROM "Media" WHERE "cloudinaryPublicId" IS NOT NULL ORDER BY "id"`);
  let checked = 0;
  for (const m of rows) {
    if (ONLY && m.id !== ONLY) continue; if (checked >= LIMIT) break; checked++;
    try {
      const r = await fetch(m.path, { method: "HEAD" }), len = Number(r.headers.get("content-length") ?? NaN);
      say(r.ok && (Number.isNaN(len) || len === m.size), `#${m.id} ${m.filename}: HTTP ${r.status}, ${Number.isNaN(len) ? "size unknown" : `${len} bytes (database says ${m.size})`}`);
    } catch (e) { say(false, `#${m.id} ${m.filename}: ${(e as Error).message}`); }
  }
  console.log(bad ? `\n${bad} problem(s).` : `\nAll checks passed (${checked} URL(s) fetched).`);
  if (bad) process.exitCode = 1;
}

async function main() {
  if (VERIFY) return verify();
  if (APPLY && !isConfigured()) { console.error("CLOUDINARY_URL is missing or malformed (expected cloudinary://<api_key>:<api_secret>@<cloud_name>)."); process.exit(2); }
  console.log(APPLY ? "APPLY mode: files are uploaded to Cloudinary." : "DRY RUN: nothing is uploaded or written. Re-run with --apply to migrate.");
  const s = { todo: 0, done: 0, cleaned: 0, failed: 0, nosrc: 0, bytes: 0 };
  let after = 0;
  for (;;) {
    const rows = await db.rows<Media>(sql`SELECT * FROM "Media" WHERE "cloudinaryPublicId" IS NULL AND ${ONLY ? sql`"id" = ${ONLY}` : sql`"id" > ${after}`} ORDER BY "id" LIMIT 20`);
    if (!rows.length) break;
    for (const m of rows) {
      after = m.id; if (s.todo >= LIMIT) break; s.todo++;
      try {
        let buf: Buffer | null = null, from = "database";
        const f = await db.maybe<{ data: Buffer }>(sql`SELECT "data" FROM "MediaFile" WHERE "mediaId" = ${m.id}`);
        if (f) buf = Buffer.from(f.data);
        else if (/^https?:\/\//i.test(m.path)) { const r = await fetch(m.path); if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`); buf = Buffer.from(await r.arrayBuffer()); from = "external url"; }
        if (!buf) { s.nosrc++; console.warn(`  #${m.id} ${m.filename}: no stored bytes and no external URL, skipped (row untouched)`); continue; }
        const mime = sniff(buf), t = mime ? ALLOWED[mime] : null; if (!mime || !t) throw new Error("unsupported content");
        if (from === "database" && m.sha256 && createHash("sha256").update(buf).digest("hex") !== m.sha256) throw new Error("stored bytes do not match the recorded sha256, not uploaded");
        let data = buf, dim = imageSize(buf, mime), cleaned = false;
        if (t.kind === "IMAGE" && (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp") && (await needsCleaning(buf, mime))) {
          const c = await cleanImage(buf, mime as ImageMime); data = c.data; dim = { width: c.width, height: c.height }; cleaned = true;
          if (!APPLY) console.log(`  #${m.id} ${m.filename}: would clean [${metadataContainers(buf, mime).join(",") || "exif/xmp/orientation"}] ${kb(buf.length)} -> ${kb(data.length)}`);
        }
        s.bytes += data.length;
        if (!APPLY) { console.log(`  #${m.id} ${m.filename}: would upload ${kb(data.length)} (${t.kind}, from ${from})`); continue; }
        const up = await uploadBuffer(data, { kind: t.kind, publicId: assetId(m.publicId, t.kind, t.ext) });
        const sha = createHash("sha256").update(data).digest("hex");
        const clash = cleaned ? await db.maybe(sql`SELECT 1 FROM "Media" WHERE "sha256" = ${sha} AND "id" <> ${m.id}`) : null; // two rows that became the same picture: the unique hash can belong to one
        await db.tx(async (tx) => {
          const n = await tx.exec(sql`UPDATE "Media" SET "path" = ${up.url}, "cloudinaryPublicId" = ${up.publicId}, "resourceType" = ${up.resourceType}, "size" = ${data.length}, "width" = ${dim?.width ?? m.width}, "height" = ${dim?.height ?? m.height},
            "sha256" = ${cleaned ? (clash ? null : sha) : m.sha256}, "updatedAt" = ${new Date()} WHERE "id" = ${m.id} AND "cloudinaryPublicId" IS NULL`);
          if (!n) throw new Error("changed while running, skipped (run again)");
          if (m.path !== up.url) { // the old URL inside article bodies and site settings now points at the new one
            await tx.exec(sql`UPDATE "Translation" SET "blocks" = replace("blocks"::text, ${m.path}, ${up.url})::jsonb WHERE strpos("blocks"::text, ${m.path}) > 0`);
            await tx.exec(sql`UPDATE "PlatformSetting" SET "value" = replace("value"::text, ${m.path}, ${up.url})::jsonb WHERE strpos("value"::text, ${m.path}) > 0`);
          }
        });
        s.done++; if (cleaned) s.cleaned++;
        console.log(`  #${m.id} ${m.filename}: -> ${up.url}${cleaned ? " (metadata removed)" : ""}`);
      } catch (e) { s.failed++; console.error(`  #${m.id} ${m.filename}: FAILED - ${(e as Error).message}`); }
    }
    if (ONLY || s.todo >= LIMIT) break;
  }
  console.log(`\n${s.todo} file(s) looked at, ${(s.bytes / 1048576).toFixed(1)} MB ${APPLY ? `: ${s.done} migrated (${s.cleaned} cleaned), ${s.failed} failed, ${s.nosrc} without a source.` : `would be uploaded; ${s.failed} could not be read, ${s.nosrc} have no source.`}`);
  if (APPLY && s.done) console.log("The old /api/media/... URLs keep working (they redirect to Cloudinary). 'MediaFile' was NOT touched. Run `npm run media:migrate -- --verify` next.");
  if (s.failed) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.end());
