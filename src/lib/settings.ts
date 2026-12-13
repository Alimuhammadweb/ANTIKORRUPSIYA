import { cache } from "react";
import { db, sql } from "./db";
import type { PlatformSetting } from "./types";
import type { L } from "./locales";
export type Site = { footer: Record<L, string>; telegram: string; facebook: string; x: string; youtube: string; instagram: string; email: string };
export const DEFAULT_SITE: Site = { footer: { uz: "", uzl: "", qq: "", qqc: "", ru: "", en: "" }, telegram: "https://t.me/antikorruz", facebook: "https://www.facebook.com/JaxongirTulyaganov?mibextid=ZbWKwL", x: "", youtube: "https://www.youtube.com/@jahongir_tulyaganov", instagram: "https://www.instagram.com/jahongir_tolaganov_rasmiy/", email: "" };
const SOCIAL = ["telegram", "facebook", "x", "youtube", "instagram"] as const;
export const getSite = cache(async (): Promise<Site> => {
  const row = await db.maybe<PlatformSetting>(sql`SELECT * FROM "PlatformSetting" WHERE "key" = 'site'`).catch(() => null), v = (row?.value as Partial<Site>) ?? {};
  const site: Site = { ...DEFAULT_SITE, ...v, footer: { ...DEFAULT_SITE.footer, ...(v.footer ?? {}) } };
  // A link left empty in the admin panel falls back to the official account (so the icons never disappear by accident).
  for (const k of SOCIAL) if (!site[k]) site[k] = DEFAULT_SITE[k];
  return site;
});
export const setSite = (v: Site) => db.exec(sql`INSERT INTO "PlatformSetting" ("key", "value", "updatedAt") VALUES ('site', ${sql.json(v)}, ${new Date()}) ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = EXCLUDED."updatedAt"`);
export const SITE_URL = (process.env.SITE_URL ?? "https://antikorrupsiya.uz").replace(/\/$/, "");
