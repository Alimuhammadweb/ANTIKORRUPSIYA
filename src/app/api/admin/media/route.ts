import { NextRequest, NextResponse } from "next/server";
import { db, sql } from "@/lib/db";
import { apiUser } from "@/lib/auth";
// Media library listing for the picker dialogs and the library grid (search + type filter + paging).
export async function GET(req: NextRequest) {
  if (!(await apiUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams, q = (sp.get("q") ?? "").slice(0, 100), kind = sp.get("kind"), page = Math.max(1, Number(sp.get("page")) || 1), take = Math.min(60, Number(sp.get("limit")) || 24);
  const like = sql.contains(q);
  const where = sql.and([["IMAGE", "VIDEO", "DOCUMENT"].includes(kind ?? "") ? sql`"kind" = ${kind}` : null, q ? sql`("filename" ILIKE ${like} OR "caption" ILIKE ${like} OR "alt" ILIKE ${like} OR "credit" ILIKE ${like})` : null]);
  const [items, total] = await Promise.all([
    db.rows(sql`SELECT "id", "path", "alt", "caption", "credit", "filename", "kind", "mime", "size", "createdAt" FROM "Media" WHERE ${where} ORDER BY "createdAt" DESC, "id" DESC LIMIT ${take} OFFSET ${(page - 1) * take}`),
    db.count(sql`SELECT count(*) FROM "Media" WHERE ${where}`),
  ]);
  return NextResponse.json({ items, total, pages: Math.max(1, Math.ceil(total / take)) });
}
