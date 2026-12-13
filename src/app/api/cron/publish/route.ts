import { NextRequest, NextResponse } from "next/server";
import { db, sql } from "@/lib/db";
import { logActivity } from "@/lib/activity";
// Publishes scheduled articles whose time has come. Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET"; any scheduler can do the same.
// (The public site also treats a due SCHEDULED article as visible, so readers never wait for this job.)
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const due = await db.rows<{ id: number }>(sql`SELECT "id" FROM "Article" WHERE "status" = 'SCHEDULED' AND "publishedAt" <= ${new Date()}`);
  for (const a of due) {
    const r = await db.exec(sql`UPDATE "Article" SET "status" = 'PUBLISHED', "updatedAt" = ${new Date()} WHERE "id" = ${a.id} AND "status" = 'SCHEDULED'`);
    if (r) { await db.exec(sql`UPDATE "TelegramSubmission" SET "status" = 'PUBLISHED' WHERE "articleId" = ${a.id}`); await logActivity(null, "scheduled publication: published automatically", a.id); }
  }
  return NextResponse.json({ published: due.length });
}
