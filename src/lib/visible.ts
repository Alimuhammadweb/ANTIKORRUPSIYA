import { sql, type Sql } from "./sql";
// SQL fragments below refer to the article table by the alias `a` ("Article" a).
// An article is public when it is PUBLISHED, or SCHEDULED and its time has come (the cron job also flips the status; this keeps the site correct even if it runs late).
export const visible = (now = new Date()): Sql => sql`(a."publishedAt" <= ${now} AND a."status" IN ('PUBLISHED', 'SCHEDULED'))`;
export const isVisible = (a: { status: string; publishedAt: Date | null }, now = new Date()) =>
  (a.status === "PUBLISHED" || a.status === "SCHEDULED") && !!a.publishedAt && a.publishedAt <= now;
/** Announcements leave public listings after their expiry date but stay in the database and the admin panel. */
export const notExpired = (now = new Date()): Sql => sql`(a."expiresAt" IS NULL OR a."expiresAt" > ${now})`;
