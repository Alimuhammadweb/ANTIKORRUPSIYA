// A local stand-in for Cloudinary's upload API, so the REAL cloudinary SDK code path (signed multipart upload, destroy) runs in the tests with no network and no
// real account. It verifies the request signature with the secret, so a wrong api_secret fails exactly like the real service ("Invalid Signature").
import http from "http";
import crypto from "crypto";
import sharp from "sharp";
import type { AddressInfo } from "net";

export type Asset = { buf: Buffer; resourceType: string; publicId: string };
export const KEY = "123456789012345", SECRET = "test-secret-not-real", CLOUD = "testcloud";

function multipart(body: Buffer, boundary: string) {
  const fields: Record<string, string> = {}; let file: Buffer | null = null;
  const sep = Buffer.from(`--${boundary}`); let pos = body.indexOf(sep);
  while (pos !== -1) {
    const next = body.indexOf(sep, pos + sep.length); if (next === -1) break;
    const part = body.subarray(pos + sep.length + 2, next - 2), hEnd = part.indexOf("\r\n\r\n"), head = part.subarray(0, hEnd).toString(), data = part.subarray(hEnd + 4);
    const name = /name="([^"]+)"/.exec(head)?.[1]; if (name) { if (/filename=/.test(head)) file = Buffer.from(data); else fields[name] = data.toString(); }
    pos = next;
  }
  return { fields, file };
}
const sign = (f: Record<string, string>) => crypto.createHash("sha1").update(Object.keys(f).filter((k) => !["file", "cloud_name", "resource_type", "api_key", "signature"].includes(k)).sort().map((k) => `${k}=${f[k]}`).join("&") + SECRET).digest("hex");

export async function startCloudinaryMock() {
  const assets = new Map<string, Asset>(), stats = { uploads: 0, destroys: 0, badSignature: 0 }; let failUploads = 0, failDestroys = 0;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const send = (code: number, o: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const m = /^\/v1_1\/([^/]+)\/(image|video|raw)\/(upload|destroy)$/.exec(req.url ?? "");
    if (req.method !== "POST" || !m || m[1] !== CLOUD) return send(404, { error: { message: "Not found" } });
    const bm = /boundary=(.+)$/.exec(String(req.headers["content-type"] ?? "")); let { fields, file } = bm ? multipart(Buffer.concat(chunks), bm[1]) : { fields: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString())), file: null };
    if (fields.api_key !== KEY || fields.signature !== sign(fields)) { stats.badSignature++; return send(401, { error: { message: "Invalid Signature" } }); }
    const rt = m[2], id = fields.public_id;
    if (m[3] === "destroy") {
      stats.destroys++; if (failDestroys > 0) { failDestroys--; return send(500, { error: { message: "boom" } }); }
      const a = assets.get(`${rt}/${id}`); if (!a) return send(200, { result: "not found" }); assets.delete(`${rt}/${id}`); return send(200, { result: "ok" });
    }
    stats.uploads++; if (failUploads > 0) { failUploads--; return send(500, { error: { message: "boom" } }); }
    if (!file || !id) return send(400, { error: { message: "missing file or public_id" } });
    const key = `${rt}/${id}`, had = assets.get(key);
    if (had && fields.overwrite === "false") file = had.buf; else assets.set(key, { buf: file, resourceType: rt, publicId: id });
    const size = rt === "image" ? await sharp(file).metadata().catch(() => null) : null;
    send(200, { public_id: id, version: 1, resource_type: rt, type: "upload", bytes: file.length, width: size?.width, height: size?.height, url: `http://res.cloudinary.com/${CLOUD}/${rt}/upload/v1/${id}`, secure_url: `https://res.cloudinary.com/${CLOUD}/${rt}/upload/v1/${id}`, ...(had ? { existing: true } : {}) });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    assets, stats, cloudinaryUrl: `cloudinary://${KEY}:${SECRET}@${CLOUD}?upload_prefix=${encodeURIComponent(base)}`,
    /** the stored bytes behind a public https URL, like fetching it from the CDN */
    byUrl: (url: string) => { const m = new RegExp(`/${CLOUD}/(image|video|raw)/upload/v1/(.+)$`).exec(url); return m ? assets.get(`${m[1]}/${m[2]}`)?.buf ?? null : null; },
    failNextUploads: (n = 1) => { failUploads = n; }, failNextDestroys: (n = 1) => { failDestroys = n; },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
