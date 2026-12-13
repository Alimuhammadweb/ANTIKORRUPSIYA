import { NextRequest, NextResponse } from "next/server";
import { apiUser, sameOrigin } from "@/lib/auth";
import { storeFileDetailed } from "@/lib/media";
import { limited } from "@/lib/ratelimit";
import { logActivity } from "@/lib/activity";

// Upload API: the browser sends the file (multipart field "file") to the application, which validates it
// on the server, cleans pictures and uploads the file to Cloudinary; PostgreSQL keeps the URL and public_id. Identical bytes are stored once and reused.
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 }); // CSRF: cross-site form posts are refused
  const u = await apiUser("media.upload"); if (!u) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (await limited(`upload:${u.id}`, 120, 60_000)) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const f = await req.formData().catch(() => null), file = f?.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  try {
    const { media: m, reused } = await storeFileDetailed(file, u.id);
    if (!reused) await logActivity(u.id, `uploaded media ${m.filename}`);
    return NextResponse.json({ media: m, reused }, { status: reused ? 200 : 201 });
  } catch (e) {
    const code = (e as Error).message;
    if (!["unsupported_type", "empty_file", "too_large"].includes(code)) console.error("upload failed:", code);
    return NextResponse.json({ error: ["unsupported_type", "empty_file", "too_large"].includes(code) ? code : "upload_failed" }, { status: ["too_large"].includes(code) ? 413 : 422 });
  }
}
