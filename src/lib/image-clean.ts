import sharp from "sharp";

// Privacy: a photo straight from a phone carries EXIF (GPS position, device make/model, timestamps), XMP, IPTC and text chunks.
// Files are served publicly, so every JPEG / PNG / WebP is decoded and re-encoded here BEFORE it is stored. The encoder is only
// asked for pixels: nothing is copied from the input except the picture itself (and its colour profile, so colours stay true), and the EXIF orientation is applied to the pixels
// (so the picture still looks upright without the tag). Video and PDF never come through this module.

export type ImageMime = "image/jpeg" | "image/png" | "image/webp";
export const IMAGE_MIMES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
/** Decompression-bomb guard: a small file can decode to hundreds of megabytes. 50 megapixels covers current phone cameras. */
export const MAX_PIXELS = 50_000_000;
const FORMAT: Record<ImageMime, string> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };
const JPEG_QUALITY = 92, WEBP_QUALITY = 92;

export type CleanImage = { data: Buffer; width: number; height: number };

const isLimit = (e: unknown) => /pixel limit|too large/i.test((e as Error)?.message ?? "");
const u32 = (b: Buffer, o: number) => b.readUInt32BE(o);

/** Names of metadata containers found directly in the file bytes (not through an image library), so the check is independent of the encoder. */
export function metadataContainers(b: Buffer, mime: string): string[] {
  const found: string[] = [];
  try {
    if (mime === "image/jpeg") {
      let i = 2;
      while (i + 4 <= b.length && b[i] === 0xff) {
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
        if (m === 0xd9 || m === 0xda) break; // end of image / start of scan: the pixel data follows
        const len = b.readUInt16BE(i + 2);
        if (m === 0xfe) found.push("COM");
        else if (m >= 0xe1 && m <= 0xef && m !== 0xe2 && m !== 0xee) found.push(`APP${m - 0xe0}`); // APP1 EXIF/XMP, APP13 Photoshop/IPTC, ... (APP2 = ICC colour profile and APP14 = Adobe colour flag are not personal data)
        i += 2 + len;
      }
    } else if (mime === "image/png") {
      let i = 8;
      while (i + 12 <= b.length) {
        const len = u32(b, i), type = b.subarray(i + 4, i + 8).toString("latin1");
        if (["tEXt", "zTXt", "iTXt", "eXIf", "tIME"].includes(type)) found.push(type);
        if (type === "IEND") break;
        i += 12 + len;
      }
    } else if (mime === "image/webp") {
      let i = 12;
      while (i + 8 <= b.length) {
        const type = b.subarray(i, i + 4).toString("latin1"), len = b.readUInt32LE(i + 4);
        if (type === "EXIF" || type === "XMP ") found.push(type.trim());
        i += 8 + len + (len & 1);
      }
    }
  } catch { /* a truncated structure ends the scan */ }
  return found;
}

/** True when the file carries personal / device metadata, or an orientation tag that a plain strip would turn into a rotated picture. Used by the legacy clean-up script. */
export async function needsCleaning(b: Buffer, mime: string): Promise<boolean> {
  if (!IMAGE_MIMES.includes(mime)) return false;
  if (metadataContainers(b, mime).length) return true;
  const m = await sharp(b, { limitInputPixels: MAX_PIXELS }).metadata();
  return !!(m.exif || m.xmp || m.iptc || m.tifftagPhotoshop || m.comments?.length || (m.orientation && m.orientation > 1));
}

function webpIsLossless(b: Buffer): boolean {
  let i = 12;
  while (i + 8 <= b.length) {
    const type = b.subarray(i, i + 4).toString("latin1"), len = b.readUInt32LE(i + 4);
    if (type === "VP8L") return true;
    if (type === "VP8 ") return false;
    i += 8 + len + (len & 1);
  }
  return false;
}

/**
 * Decode and re-encode the picture without any metadata. Throws Error("unsupported_type") when the bytes are not really an image of
 * the claimed type (or cannot be decoded) and Error("too_large") when the picture has more than MAX_PIXELS.
 * Quality: PNG is lossless; a lossless WebP stays lossless; JPEG and lossy WebP are re-encoded at quality 92.
 */
export async function cleanImage(input: Buffer, mime: ImageMime): Promise<CleanImage> {
  try {
    const animated = mime === "image/webp"; // an animated WebP keeps its frames
    const base = () => sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "error", animated });
    const meta = await base().metadata();
    if (meta.format !== FORMAT[mime] || !meta.width || !meta.height) throw new Error("unsupported_type"); // the real format must match what the bytes announce
    let img = base();
    if (!meta.pages || meta.pages <= 1) img = img.rotate(); // apply the EXIF orientation to the pixels, then the tag is gone with the rest
    if (meta.hasProfile) img = img.keepIccProfile(); // the ICC colour profile describes how to show the pixels (wide-gamut phone photos); it is not personal data, and dropping it would change the colours
    const out = mime === "image/jpeg" ? img.jpeg({ quality: JPEG_QUALITY })
      : mime === "image/png" ? img.png({ compressionLevel: 9, palette: !!meta.isPalette })
      : img.webp(webpIsLossless(input) ? { lossless: true } : { quality: WEBP_QUALITY, alphaQuality: 100 });
    const data = await out.toBuffer(); // no withMetadata / keepExif / keepXmp / keepIccProfile: nothing but pixels is written
    const after = await sharp(data, { limitInputPixels: MAX_PIXELS }).metadata();
    if (after.format !== FORMAT[mime] || !after.width || !after.height) throw new Error("unsupported_type");
    // fail closed: if anything personal is still in the output, the file is not stored
    if (metadataContainers(data, mime).length || after.exif || after.xmp || after.iptc || after.tifftagPhotoshop || after.comments?.length) throw new Error("metadata_not_removed");
    return { data, width: after.width, height: after.pageHeight ?? after.height };
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === "unsupported_type" || msg === "metadata_not_removed") throw e;
    throw new Error(isLimit(e) ? "too_large" : "unsupported_type");
  }
}
