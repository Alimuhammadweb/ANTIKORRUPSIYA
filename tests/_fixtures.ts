// Test pictures that really carry private metadata (GPS, device make/model, XMP, PNG text chunks).
import sharp from "sharp";
import zlib from "zlib";

export const SECRETS = ["SecretMakerCorp", "PhoneModel-9000", "SpyCam-1.0", "SecretXmpTool", "SecretPngText", "SecretOwnerName"];
export const EXIF = {
  IFD0: { Make: "SecretMakerCorp", Model: "PhoneModel-9000", Software: "SpyCam-1.0", Copyright: "SecretOwnerName" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "41/1 18/1 37/1", GPSLongitudeRef: "E", GPSLongitude: "69/1 16/1 29/1" },
};
export const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="SecretXmpTool"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

/** Deterministic picture with a gradient and some structure, so "the picture is still the same" is a real check. `seed` makes pictures differ. */
export function raw(width = 96, height = 64, channels: 3 | 4 = 3, seed = 0) {
  const b = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * channels;
    b[o] = (x * 255 / width + seed * 37) % 256; b[o + 1] = (y * 255 / height + seed * 91) % 256; b[o + 2] = ((x + y) * 2 + seed * 13) % 256;
    if (channels === 4) b[o + 3] = x < width / 2 ? 255 : 128; // half transparent
  }
  return { data: b, info: { width, height, channels } };
}
const base = (seed = 0, w = 96, h = 64, ch: 3 | 4 = 3) => { const r = raw(w, h, ch, seed); return sharp(r.data, { raw: r.info }); };

export const jpegWithGps = (seed = 0) => base(seed).jpeg({ quality: 95 }).withExif(EXIF).withXmp(XMP).toBuffer();
export const webpWithGps = (seed = 0, lossless = false) => base(seed).webp(lossless ? { lossless: true } : { quality: 90 }).withExif(EXIF).withXmp(XMP).toBuffer();
/** PNG with an EXIF (eXIf) chunk plus a tEXt chunk and a tIME chunk, written by hand. */
export async function pngWithGps(seed = 0, opts: { alpha?: boolean; palette?: boolean } = {}) {
  let img = base(seed, 96, 64, opts.alpha ? 4 : 3).png(opts.palette ? { palette: true, colours: 16 } : {});
  const png = await img.withExif(EXIF).toBuffer();
  const chunk = (type: string, data: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "latin1"), data]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const at = png.indexOf(Buffer.from("IDAT")) - 4; // insert before the first IDAT
  return Buffer.concat([png.subarray(0, at), chunk("tEXt", Buffer.from("Comment\0SecretPngText", "latin1")), chunk("tIME", Buffer.from([0x07, 0xea, 1, 2, 3, 4, 5])), png.subarray(at)]);
}
/** JPEG whose EXIF orientation is 6 (rotate 90° clockwise to display): stored 96x64, displayed 64x96. */
export const jpegRotated = () => base(3).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
export const jpegWithP3 = () => sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 100, b: 50 } } }).withIccProfile("p3").jpeg({ quality: 100 }).withExif(EXIF).toBuffer();

export const decode = async (b: Buffer) => { const r = await sharp(b).raw().toBuffer({ resolveWithObject: true }); return { data: r.data, ...r.info }; };
export const meanDiff = (a: Buffer, b: Buffer) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
export const hasSecret = (b: Buffer) => SECRETS.filter((s) => b.includes(Buffer.from(s)));
export const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\nSecretOwnerName\n");
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(300, 7), Buffer.from("SecretOwnerName")]);
