// The only file that talks to Cloudinary. Configuration comes from ONE variable, CLOUDINARY_URL (cloudinary://<api_key>:<api_secret>@<cloud_name>),
// which the SDK reads itself; the secret is never logged or returned to a browser.
import { v2 as cloudinary } from "cloudinary";
import type { MediaKind } from "./types";

export type ResourceType = "image" | "video" | "raw";
export type Uploaded = { publicId: string; url: string; resourceType: ResourceType; bytes: number; width: number | null; height: number | null };

/** IMAGE -> image, VIDEO -> video, DOCUMENT (PDF) -> raw (delivered byte for byte, never transformed). */
export const resourceTypeOf = (k: MediaKind): ResourceType => (k === "IMAGE" ? "image" : k === "VIDEO" ? "video" : "raw");
export const FOLDER = "antikorr";

export const isConfigured = () => /^cloudinary:\/\/[^:]+:[^@]+@.+/.test(process.env.CLOUDINARY_URL ?? "");
function ready() {
  if (!isConfigured()) throw new Error("storage_not_configured"); // CLOUDINARY_URL missing or malformed
  cloudinary.config({ secure: true });                           // re-reads CLOUDINARY_URL; always return https URLs
  return cloudinary;
}

/** Cloudinary public_id of a file: <folder>/<uuid>. A raw (PDF) asset keeps its extension, because for raw files the extension is part of the id. */
export const assetId = (uuid: string, kind: MediaKind, ext: string) => `${FOLDER}/${uuid}${kind === "DOCUMENT" ? `.${ext}` : ""}`;

/** Upload bytes. Never overwrites an existing asset (a clash is an error, not a silent replacement). */
export function uploadBuffer(buf: Buffer, o: { kind: MediaKind; publicId: string }): Promise<Uploaded> {
  const c = ready(), resource_type = resourceTypeOf(o.kind);
  return new Promise((resolve, reject) => {
    const s = c.uploader.upload_stream({ public_id: o.publicId, resource_type, overwrite: false, unique_filename: false, use_filename: false, ...(o.kind === "VIDEO" ? { chunk_size: 6_000_000 } : {}) }, (err, r) => {
      if (err || !r) return reject(new Error(`cloudinary_upload_failed: ${(err as { message?: string } | undefined)?.message ?? "no response"}`));
      resolve({ publicId: r.public_id, url: r.secure_url, resourceType: resource_type, bytes: r.bytes, width: r.width ?? null, height: r.height ?? null });
    });
    s.end(buf);
  });
}

/** Delete an asset (and purge it from the CDN cache). "not found" counts as success: the goal state, "no such asset", is reached either way. */
export async function destroyAsset(publicId: string, resourceType: string): Promise<"deleted" | "not_found"> {
  const c = ready();
  const r = await c.uploader.destroy(publicId, { resource_type: resourceType as ResourceType, invalidate: true });
  if (r.result === "ok") return "deleted";
  if (r.result === "not found") return "not_found";
  throw new Error(`cloudinary_destroy_failed: ${String(r.result)}`);
}
