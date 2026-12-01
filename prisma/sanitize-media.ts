// One-time clean-up of pictures that were stored BEFORE metadata stripping existed (EXIF / GPS / device data / XMP / IPTC / text chunks).
//
//   npm run media:sanitize                                   DRY RUN (default): reads, reports, writes NOTHING
//   npm run media:sanitize -- --apply --backup-dir=./media-backup
//                                                            cleans the pictures that need it; every original is first written to the backup folder
//   npm run media:sanitize -- --apply --no-backup            only after you took your own backup (e.g. pg_dump); says so explicitly
//   Options: --id=123 (one picture)   --limit=50 (at most that many pictures that need cleaning)
//
// What it does to a picture that has metadata: the stored bytes are replaced by the cleaned ones (same pixels, orientation applied, no metadata),
// and size / width / height / sha256 are updated. The row, its public URL (/api/media/<id>.<ext>) and every article / cover / album link stay exactly
// as they are. Pictures without metadata are not touched at all (no re-encoding, no quality loss). Nothing is ever deleted.
// Needs DATABASE_URL. Safe to run repeatedly.
import { createHash } from "crypto";
import { mkdir, writeFile, stat } from "fs/promises";
import path from "path";
import { cleanImage, metadataContainers, needsCleaning, type ImageMime } from "../src/lib/image-clean";
import { db } from "../src/lib/db";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const APPLY = process.argv.includes("--apply"), NO_BACKUP = process.argv.includes("--no-backup"), BACKUP_DIR = arg("backup-dir");
const ONLY = arg("id") ? Number(arg("id")) : null, LIMIT = arg("limit") ? Number(arg("limit")) : Infinity;
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

async function main() {
  if (APPLY && !BACKUP_DIR && !NO_BACKUP) { console.error("Refusing to modify anything without a backup plan: add --backup-dir=<folder> (originals are saved there first) or --no-backup (you already have your own backup)."); process.exit(2); }
  if (APPLY && BACKUP_DIR) await mkdir(BACKUP_DIR, { recursive: true });
  console.log(APPLY ? `APPLY mode (${BACKUP_DIR ? `originals are saved to ${path.resolve(BACKUP_DIR)} first` : "NO file backup"})` : "DRY RUN: nothing is written. Re-run with --apply to clean.");
  const s = { scanned: 0, clean: 0, found: 0, cleaned: 0, failed: 0, sha_conflicts: 0, saved: 0 };
  let after = 0;
  for (;;) {
    const rows = await db.media.findMany({ where: { kind: "IMAGE", mime: { in: ["image/jpeg", "image/png", "image/webp"] }, id: ONLY ? ONLY : { gt: after } }, orderBy: { id: "asc" }, take: 20, select: { id: true, publicId: true, filename: true, mime: true, size: true, sha256: true } });
    if (!rows.length) break;
    for (const m of rows) {
      after = m.id; if (s.found >= LIMIT) break;
      s.scanned++;
      try {
        const file = await db.mediaFile.findUnique({ where: { mediaId: m.id } }); if (!file) { console.warn(`  #${m.id} ${m.filename}: no stored bytes, skipped`); continue; }
        const buf = Buffer.from(file.data);
        if (!(await needsCleaning(buf, m.mime))) { s.clean++; continue; }
        s.found++;
        const found = metadataContainers(buf, m.mime).join(",") || "exif/xmp/orientation";
        const c = await cleanImage(buf, m.mime as ImageMime);
        if (!APPLY) { console.log(`  #${m.id} ${m.filename}: would clean [${found}] ${kb(buf.length)} -> ${kb(c.data.length)}`); continue; }
        if (BACKUP_DIR) { // the original is on disk (and its size verified) before the database row is touched; an existing backup file is never overwritten
          const file2 = path.join(BACKUP_DIR, `${m.id}-${m.publicId}.${m.mime.split("/")[1].replace("jpeg", "jpg")}`);
          await writeFile(file2, buf, { flag: "wx" }).catch((e) => { if ((e as { code?: string }).code !== "EEXIST") throw e; });
          if ((await stat(file2)).size !== buf.length) throw new Error(`backup ${file2} does not match the original, not modified`);
        }
        const sha = createHash("sha256").update(c.data).digest("hex");
        const clash = await db.media.findFirst({ where: { sha256: sha, NOT: { id: m.id } }, select: { id: true } }); // two rows that become the same picture: the unique hash can only belong to one
        if (clash) s.sha_conflicts++;
        await db.$transaction(async (tx) => {
          const cur = await tx.media.updateMany({ where: { id: m.id, size: m.size, sha256: m.sha256 }, data: { size: c.data.length, width: c.width, height: c.height, sha256: clash ? null : sha } }); // only if it was not replaced meanwhile
          if (!cur.count) throw new Error("changed while running, skipped (run again)");
          await tx.mediaFile.update({ where: { mediaId: m.id }, data: { data: c.data as unknown as Uint8Array<ArrayBuffer> } });
        });
        s.cleaned++; s.saved += buf.length - c.data.length;
        console.log(`  #${m.id} ${m.filename}: cleaned [${found}] ${kb(buf.length)} -> ${kb(c.data.length)}${clash ? ` (same picture as #${clash.id}: hash left empty)` : ""}`);
      } catch (e) { s.failed++; console.error(`  #${m.id} ${m.filename}: FAILED - ${(e as Error).message}`); }
    }
    if (ONLY || s.found >= LIMIT) break;
  }
  console.log(`\n${s.scanned} picture(s) scanned: ${s.clean} already clean, ${s.found} with metadata${APPLY ? `, ${s.cleaned} cleaned, ${s.failed} failed` : ` (dry run, ${s.failed} could not be read)`}.`);
  if (s.sha_conflicts) console.log(`${s.sha_conflicts} cleaned picture(s) are identical to another stored picture; their hash was left empty (both rows and all links are kept).`);
  if (APPLY && s.cleaned) console.log("The old URLs are cached 'immutable' for a year by browsers and CDNs: purge your CDN / site cache for /api/media/* so nobody is served the old file.");
  if (s.failed) process.exitCode = 1;
}
main().finally(() => db.$disconnect());
