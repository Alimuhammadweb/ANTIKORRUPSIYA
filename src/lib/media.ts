import { createHash, randomUUID } from "crypto";
import { Prisma, type Media, type MediaKind } from "@prisma/client";
import { db } from "./db";
import { mediaUrls } from "./blocks";
import { cleanImage, type ImageMime } from "./image-clean";

const MB = 1024 * 1024;
// Files are stored in PostgreSQL and uploaded through the application, so the limits are deliberately modest.
export const LIMIT: Record<MediaKind, number> = { IMAGE: 10 * MB, VIDEO: 50 * MB, DOCUMENT: 20 * MB };
export const ALLOWED: Record<string, { kind: MediaKind; ext: string }> = {
  "image/jpeg": { kind: "IMAGE", ext: "jpg" }, "image/png": { kind: "IMAGE", ext: "png" }, "image/webp": { kind: "IMAGE", ext: "webp" },
  "video/mp4": { kind: "VIDEO", ext: "mp4" }, "video/webm": { kind: "VIDEO", ext: "webm" }, "application/pdf": { kind: "DOCUMENT", ext: "pdf" },
};
/** Real content type from the first bytes. The declared type is never trusted. */
export function sniff(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 12 && b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (b.length >= 8 && b.subarray(4, 8).toString() === "ftyp") return "video/mp4";
  if (b.length >= 4 && b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video/webm";
  if (b.length >= 5 && b.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  return null;
}
/** Pixel size of PNG, JPEG and WebP files, read from the file header. Null for other types or unreadable headers. */
export function imageSize(b: Buffer, mime: string): { width: number; height: number } | null {
  try {
    if (mime === "image/png" && b.length >= 24) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (mime === "image/jpeg") {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        i += 2 + b.readUInt16BE(i + 2);
      }
      return null;
    }
    if (mime === "image/webp" && b.length >= 30) {
      const t = b.subarray(12, 16).toString();
      if (t === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (t === "VP8L") { const v = b.readUInt32LE(21); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
      if (t === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    }
  } catch { /* fall through */ }
  return null;
}
export const cleanName = (s: string) => s.replace(/[\u0000-\u001f\\/]+/g, "").trim().slice(0, 200) || "file";
/** Public URL of a stored file. The file itself is served from PostgreSQL by GET /api/media/[file]. */
export const mediaPath = (publicId: string, ext: string) => `/api/media/${publicId}.${ext}`;

export type Stored = { media: Media; reused: boolean };
/** The one way a file enters the library: validate on the server (real type from the bytes, size limit), strip metadata from pictures, store the bytes in PostgreSQL next to their metadata. Identical (cleaned) bytes are stored once. `reused: true` means the row already existed and was NOT created by this call. */
export async function storeBuffer(buf: Buffer, filename: string, userId?: number | null): Promise<Stored> {
  const mime = sniff(buf), t = mime ? ALLOWED[mime] : null;
  if (!mime || !t) throw new Error("unsupported_type");
  if (buf.length < 1) throw new Error("empty_file");
  if (buf.length > LIMIT[t.kind]) throw new Error("too_large");
  let data = buf, dim = imageSize(buf, mime);
  if (t.kind === "IMAGE") { // EXIF / GPS / device data never reaches the database: the stored picture is the cleaned one. Video and PDF are stored untouched.
    const c = await cleanImage(buf, mime as ImageMime);
    if (c.data.length > LIMIT.IMAGE) throw new Error("too_large");
    data = c.data; dim = { width: c.width, height: c.height };
  }
  const sha = createHash("sha256").update(data).digest("hex");
  const dup = await db.media.findUnique({ where: { sha256: sha } }); if (dup) return { media: dup, reused: true };
  const publicId = randomUUID();
  try {
    const media = await db.media.create({ data: { publicId, path: mediaPath(publicId, t.ext), kind: t.kind, mime, size: data.length, width: dim?.width, height: dim?.height, sha256: sha, filename: cleanName(filename), uploadedById: userId ?? null, file: { create: { data: data as unknown as Uint8Array<ArrayBuffer> } } } });
    return { media, reused: false };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") { const again = await db.media.findUnique({ where: { sha256: sha } }); if (again) return { media: again, reused: true }; } // concurrent upload of the same bytes
    throw e;
  }
}
/** Server-side store for a File (upload API, Telegram bot), reporting whether the row was created now or already existed. */
export async function storeFileDetailed(file: File, userId?: number): Promise<Stored> {
  const t = ALLOWED[file.type]; if (t && file.size > LIMIT[t.kind]) throw new Error("too_large"); // cheap early check before the bytes are read
  return storeBuffer(Buffer.from(await file.arrayBuffer()), file.name, userId);
}
export async function storeFile(file: File, userId?: number): Promise<Media> { return (await storeFileDetailed(file, userId)).media; }
/** Deleting the row also deletes the bytes (cascade). Callers check usageOf() first. */
export async function removeMedia(m: Pick<Media, "id">) { await db.media.delete({ where: { id: m.id } }); }
/**
 * Rollback helper for a request that failed after storing files. `ids` must be ONLY the rows this request created (storeBuffer reported reused: false);
 * a row that already existed is never passed in. Even so, each row is locked and checked again inside one transaction and is deleted only when nothing
 * references it (cover, album, article body): a concurrent request that reused the same bytes keeps its file.
 */
export async function removeCreatedMedia(ids: number[]): Promise<{ removed: number[]; kept: number[] }> {
  const uniq = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0), removed: number[] = [], kept: number[] = [];
  if (!uniq.length) return { removed, kept };
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: number; path: string }[]>`SELECT "id", "path" FROM "Media" WHERE "id" IN (${Prisma.join(uniq)}) ORDER BY "id" FOR UPDATE`; // the lock waits for a reference that is being written right now
    for (const m of rows) {
      const album = await tx.articleImage.count({ where: { mediaId: m.id } }), cover = await tx.article.count({ where: { coverId: m.id } });
      const body = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "Translation" WHERE strpos("blocks"::text, ${m.path}) > 0`;
      if (album + cover + (body[0]?.n ?? 0) > 0) { kept.push(m.id); continue; }
      await tx.media.delete({ where: { id: m.id } }); removed.push(m.id);
    }
  }, { timeout: 15_000 });
  return { removed, kept };
}

export type Usage = { id: number; title: string; where: string; status: string }[];
/** Everything that references this file: covers, albums and links inside article bodies. */
export async function usageOf(m: Pick<Media, "id" | "path">): Promise<Usage> {
  const [covers, albums, bodies] = await Promise.all([
    db.article.findMany({ where: { coverId: m.id }, select: { id: true, status: true, translations: { select: { title: true }, take: 1 } } }),
    db.articleImage.findMany({ where: { mediaId: m.id }, select: { article: { select: { id: true, status: true, translations: { select: { title: true }, take: 1 } } } } }),
    db.$queryRaw<{ articleId: number; title: string; blocks: unknown; status: string }[]>`
      SELECT t."articleId", t."title", t."blocks", a."status"::text AS status FROM "Translation" t JOIN "Article" a ON a."id" = t."articleId" WHERE strpos(t."blocks"::text, ${m.path}) > 0`,
  ]);
  const r: Usage = [];
  covers.forEach((a) => r.push({ id: a.id, title: a.translations[0]?.title ?? `#${a.id}`, where: "cover", status: a.status }));
  albums.forEach(({ article: a }) => r.push({ id: a.id, title: a.translations[0]?.title ?? `#${a.id}`, where: "album", status: a.status }));
  bodies.filter((b) => mediaUrls(b.blocks).includes(m.path)).forEach((b) => r.push({ id: b.articleId, title: b.title, where: "body", status: b.status }));
  return r;
}
export const usageCount = async (m: Pick<Media, "id" | "path">) => (await usageOf(m)).length;
