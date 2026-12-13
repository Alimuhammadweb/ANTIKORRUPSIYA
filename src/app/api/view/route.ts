import { NextRequest, NextResponse } from "next/server";
import { db, sql } from "@/lib/db";
import { visible } from "@/lib/visible";
import { limited } from "@/lib/ratelimit";
// Counts one view per browser per article per 30 minutes (cookie `v<id>` = "seen"; it holds no identity). Per-IP flood limit as a second guard.
// Bots that do not run JavaScript never call this endpoint. Only public articles count.
export async function POST(req: NextRequest) {
  const id = Number((await req.json().catch(() => ({}))).id);
  if (!Number.isInteger(id) || id < 1) return new NextResponse(null, { status: 400 });
  const name = `v${id}`;
  if (req.cookies.get(name)) return new NextResponse(null, { status: 204 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  if (await limited(`view:${ip}:${id}`, 5, 30 * 60_000)) return new NextResponse(null, { status: 204 });
  if (!(await db.maybe(sql`SELECT a."id" FROM "Article" a WHERE a."id" = ${id} AND ${visible()}`))) return new NextResponse(null, { status: 404 });
  const day = new Date(new Date().toISOString().slice(0, 10));
  // Counter bookkeeping only: "updatedAt" is the time the CONTENT last changed, so a page view must not move it.
  await db.tx(async (tx) => {
    await tx.exec(sql`UPDATE "Article" SET "views" = "views" + 1 WHERE "id" = ${id}`);
    await tx.exec(sql`INSERT INTO "ArticleView" ("articleId", "day", "count") VALUES (${id}, ${day}::date, 1) ON CONFLICT ("articleId", "day") DO UPDATE SET "count" = "ArticleView"."count" + 1`);
  });
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(name, "1", { maxAge: 1800, httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  return res;
}
