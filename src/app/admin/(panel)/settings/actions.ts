"use server";
import { redirect } from "next/navigation";
import { requirePerm } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { setSite, DEFAULT_SITE, type Site } from "@/lib/settings";
import { LANGS } from "@/lib/locales";
export async function saveSettings(f: FormData) {
  const u = await requirePerm("settings.manage"); const s = (k: string, n = 300) => String(f.get(k) ?? "").trim().slice(0, n);
  const url = (k: string) => { const v = s(k, 300); return v && !/^https:\/\//i.test(v) ? null : v; };
  const tg = url("telegram"), fb = url("facebook"), x = url("x"), yt = url("youtube"), ig = url("instagram"); if ([tg, fb, x, yt, ig].some((v) => v === null)) redirect("/admin/settings?e=invalid");
  await setSite({ ...DEFAULT_SITE, footer: Object.fromEntries(LANGS.map((l) => [l, s(`footer_${l}`)])) as Site["footer"], telegram: tg!, facebook: fb!, x: x!, youtube: yt!, instagram: ig!, email: s("email", 200) });
  await logActivity(u.id, "platform settings saved"); redirect("/admin/settings?ok=1");
}
