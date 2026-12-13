import { NextRequest, NextResponse } from "next/server";
import { db, sql } from "@/lib/db";
import type { Translation, SpecialProjectTranslation } from "@/lib/types";
import { isLang, hp, splitPath } from "@/lib/locales";
import { dec } from "@/lib/slug";
import { findCategory, findTag, findSection, slugOf } from "@/lib/queries";
import { isVisible } from "@/lib/visible";

// Language switch. Keeps the visitor on the same page:
//  article   -> the same article in the target language when a real translation exists, otherwise the original-language article under the new interface language
//  category / tag / section -> the same one with the target language's slug (the default language has no URL prefix, see hp)
//  project -> the project's version in the target language, else the same project in its available language
//  anything else  -> the same path in the target language
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams, to = q.get("to") ?? "", qs = q.get("qs");
  const go = (p: string) => { const r = NextResponse.redirect(new URL(p, req.url)); if (isLang(to)) r.cookies.set("site_lang", to, { path: "/", maxAge: 365 * 86400, sameSite: "lax" }); return r; }; // remembers the visitor's choice
  if (!isLang(to)) return go("/");
  // `path` is the path the visitor sees in the address bar: "/ru/article/x" or, for the default language, "/article/x" (a legacy "/uz/article/x" is understood too)
  const [from, inner] = splitPath((q.get("path") ?? "/").split("?")[0]), [, kind, raw] = inner.split("/"), slug = raw ? dec(raw) : "";
  if (kind === "article" && slug) {
    // the slug may belong to another language than the interface one (an article shown under a language it was not translated into)
    const cur = (await db.maybe<Translation>(sql`SELECT * FROM "Translation" WHERE "lang" = ${from} AND "slug" = ${slug}`)) ?? (await db.maybe<Translation>(sql`SELECT * FROM "Translation" WHERE "slug" = ${slug} ORDER BY "id" LIMIT 1`));
    if (!cur) return go(hp(to));
    const target = await db.maybe<Translation & { astatus: string; apublishedAt: Date | null }>(sql`SELECT t.*, a."status"::text AS astatus, a."publishedAt" AS "apublishedAt" FROM "Translation" t JOIN "Article" a ON a."id" = t."articleId" WHERE t."articleId" = ${cur.articleId} AND t."lang" = ${to}`);
    if (target && target.status === "PUBLISHED" && isVisible({ status: target.astatus, publishedAt: target.apublishedAt })) return go(hp(to, `/article/${encodeURIComponent(target.slug)}`));
    return go(hp(to, `/article/${encodeURIComponent(cur.slug)}`)); // no published translation: the SAME article, shown in its original language (never another article)
  }
  if (kind === "project" && slug) {
    const cur = (await db.maybe<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "lang" = ${from} AND "slug" = ${slug}`)) ?? (await db.maybe<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "slug" = ${slug} ORDER BY "id" LIMIT 1`));
    if (!cur) return go(hp(to, "/projects"));
    const target = await db.maybe<SpecialProjectTranslation>(sql`SELECT * FROM "SpecialProjectTranslation" WHERE "projectId" = ${cur.projectId} AND "lang" = ${to}`);
    return go(hp(to, `/project/${encodeURIComponent((target ?? cur).slug)}`)); // no version in that language: the same project, flagged as shown in its available language
  }
  if ((kind === "category" || kind === "tag" || kind === "section") && slug) {
    const item = kind === "category" ? await findCategory(from, slug) : kind === "tag" ? await findTag(from, slug) : await findSection(from, slug);
    return go(item ? hp(to, `/${kind}/${encodeURIComponent(slugOf(item, to))}`) : hp(to));
  }
  return go(hp(to, `${inner === "/" ? "" : inner}${qs && kind === "search" ? `?${qs}` : ""}`));
}
