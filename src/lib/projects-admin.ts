import { z } from "zod";
import { db, sql, isUnique } from "./db";
import type { Lang, SpecialProject } from "./types";
import { logActivity } from "./activity";
import { LANGS } from "./locales";
import { can, type Actor } from "./permissions";
import { slugify } from "./slug";
import type { Outcome } from "./article-save";

const LIST = "/admin/projects";
const fail = (to: string, code: string): Outcome => ({ to, code, kind: "e" });
const Version = z.object({ title: z.string().trim().max(200), slug: z.string().trim().max(100), description: z.string().trim().max(2000), seoTitle: z.string().trim().max(200), seoDescription: z.string().trim().max(400) });

/** Create / update a special project with its language versions. A language with neither title nor slug has no version. Needs article.editAny (editors and above). */
export async function saveProjectCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "article.editAny")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, back = id ? `${LIST}/${id}` : `${LIST}/new`;
  const prev = id ? await db.maybe<SpecialProject>(sql`SELECT * FROM "SpecialProject" WHERE "id" = ${id}`) : null; if (id && !prev) return fail(LIST, "not_found");
  const status = f.get("status") === "PUBLISHED" ? "PUBLISHED" : "DRAFT", coverId = Number(f.get("coverId")) || null;
  if (coverId && !(await db.maybe(sql`SELECT "id" FROM "Media" WHERE "id" = ${coverId} AND "kind" = 'IMAGE'`))) return fail(back, "invalid");
  const versions: { lang: Lang; title: string; slug: string; description: string; seoTitle: string | null; seoDescription: string | null }[] = [];
  for (const l of LANGS) {
    const p = Version.safeParse({ title: f.get(`ptitle_${l}`) ?? "", slug: f.get(`pslug_${l}`) ?? "", description: f.get(`pdesc_${l}`) ?? "", seoTitle: f.get(`pseo_${l}`) ?? "", seoDescription: f.get(`pseod_${l}`) ?? "" });
    if (!p.success) return fail(back, "invalid");
    const v = p.data; if (!v.title && !v.slug) continue;
    if (!v.title) return fail(back, "title_required");
    const slug = slugify(v.slug || v.title); if (!slug) return fail(back, "invalid");
    versions.push({ lang: l, title: v.title, slug, description: v.description, seoTitle: v.seoTitle || null, seoDescription: v.seoDescription || null });
  }
  if (!versions.length) return fail(back, "names_required");
  for (const v of versions) if (await db.maybe(sql`SELECT 1 FROM "SpecialProjectTranslation" WHERE "lang" = ${v.lang} AND "slug" = ${v.slug} ${id ? sql`AND "projectId" <> ${id}` : sql``} LIMIT 1`)) return fail(back, "slug_taken");
  const now = new Date();
  try {
    const saved = await db.tx(async (tx) => {
      const publishedAt = status === "PUBLISHED" ? prev?.publishedAt ?? now : prev?.publishedAt ?? null;
      let key = prev?.key ?? slugify(versions.find((v) => v.lang === "uz")?.title ?? versions[0].title) ?? "project";
      if (!prev) { if (await tx.maybe(sql`SELECT 1 FROM "SpecialProject" WHERE "key" = ${key}`)) key = `${key}-${now.getTime().toString(36).slice(-4)}`; }
      const p = prev
        ? await tx.one<{ id: number }>(sql`UPDATE "SpecialProject" SET "status" = ${status}, "coverId" = ${coverId}, "publishedAt" = ${publishedAt}, "updatedAt" = ${now} WHERE "id" = ${id} RETURNING "id"`)
        : await tx.one<{ id: number }>(sql`INSERT INTO "SpecialProject" ("key", "status", "coverId", "publishedAt", "updatedAt") VALUES (${key}, ${status}, ${coverId}, ${publishedAt}, ${now}) RETURNING "id"`);
      await tx.exec(sql`DELETE FROM "SpecialProjectTranslation" WHERE "projectId" = ${p.id} AND NOT ("lang" = ANY(${versions.map((v) => v.lang)}::"Lang"[]))`);
      for (const v of versions) await tx.exec(sql`
        INSERT INTO "SpecialProjectTranslation" ("projectId", "lang", "slug", "title", "description", "seoTitle", "seoDescription") VALUES (${p.id}, ${v.lang}, ${v.slug}, ${v.title}, ${v.description}, ${v.seoTitle}, ${v.seoDescription})
        ON CONFLICT ("projectId", "lang") DO UPDATE SET "slug" = EXCLUDED."slug", "title" = EXCLUDED."title", "description" = EXCLUDED."description", "seoTitle" = EXCLUDED."seoTitle", "seoDescription" = EXCLUDED."seoDescription"`);
      await tx.exec(sql`INSERT INTO "Activity" ("userId", "action") VALUES (${u.id}, ${`project ${prev ? "updated" : "created"}: ${v0(versions)} (${status})`.slice(0, 300)})`);
      return p;
    });
    return { to: `${LIST}/${saved.id}?ok=1`, code: "1", kind: "ok", revalidate: [LIST, `${LIST}/${saved.id}`] };
  } catch (e) { return fail(back, isUnique(e) ? "slug_taken" : "save_failed"); }
}
const v0 = (v: { title: string }[]) => v[0].title.slice(0, 80);

/** Deleting a project removes the project, its language versions and the links to articles. Articles and media are never deleted (needs article.delete). */
export async function deleteProjectCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "article.delete")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, p = await db.maybe<SpecialProject & { articles: number }>(sql`SELECT p.*, (SELECT count(*) FROM "ArticleProject" ap WHERE ap."projectId" = p."id") AS "articles" FROM "SpecialProject" p WHERE p."id" = ${id}`);
  if (!p) return fail(LIST, "not_found");
  await db.exec(sql`DELETE FROM "SpecialProject" WHERE "id" = ${id}`);
  if (await db.count(sql`SELECT count(*) FROM "SpecialProject" WHERE "id" = ${id}`)) return fail(LIST, "delete_failed");
  await logActivity(u.id, `project deleted: ${p.key} (${p.articles} articles un-linked, none deleted)`);
  return { to: `${LIST}?ok=deleted`, code: "deleted", kind: "ok", revalidate: [LIST] };
}

const proj = (id: number) => `${LIST}/${id}`;
/** Attach an article to a project (appended at the end). Repeating it changes nothing. */
export async function attachArticleCore(u: Actor, f: FormData): Promise<Outcome> {
  const projectId = Number(f.get("projectId")) || 0, articleId = Number(f.get("articleId")) || 0;
  if (!can(u, "article.editAny")) return fail(proj(projectId), "forbidden");
  const [p, a] = await Promise.all([db.maybe(sql`SELECT "id" FROM "SpecialProject" WHERE "id" = ${projectId}`), db.maybe(sql`SELECT "id" FROM "Article" WHERE "id" = ${articleId}`)]);
  if (!p || !a) return fail(LIST, "not_found");
  const last = await db.count(sql`SELECT COALESCE(MAX("position"), 0) FROM "ArticleProject" WHERE "projectId" = ${projectId}`);
  try { await db.exec(sql`INSERT INTO "ArticleProject" ("projectId", "articleId", "position") VALUES (${projectId}, ${articleId}, ${last + 1})`); } catch (e) { if (!isUnique(e)) return fail(proj(projectId), "save_failed"); }
  return { to: `${proj(projectId)}?ok=attached`, code: "attached", kind: "ok", revalidate: [proj(projectId)] };
}
export async function detachArticleCore(u: Actor, f: FormData): Promise<Outcome> {
  const projectId = Number(f.get("projectId")) || 0, articleId = Number(f.get("articleId")) || 0;
  if (!can(u, "article.editAny")) return fail(proj(projectId), "forbidden");
  await db.exec(sql`DELETE FROM "ArticleProject" WHERE "projectId" = ${projectId} AND "articleId" = ${articleId}`);
  return { to: `${proj(projectId)}?ok=detached`, code: "detached", kind: "ok", revalidate: [proj(projectId)] };
}
/** Move one article up or down inside the project; positions are re-numbered 1..n so the order is always unambiguous. */
export async function moveArticleCore(u: Actor, f: FormData): Promise<Outcome> {
  const projectId = Number(f.get("projectId")) || 0, articleId = Number(f.get("articleId")) || 0, dir = f.get("dir") === "up" ? -1 : 1;
  if (!can(u, "article.editAny")) return fail(proj(projectId), "forbidden");
  const rows = await db.rows<{ articleId: number }>(sql`SELECT "articleId" FROM "ArticleProject" WHERE "projectId" = ${projectId} ORDER BY "position" ASC, "articleId" ASC`);
  const i = rows.findIndex((r) => r.articleId === articleId), j = i + dir; if (i < 0) return fail(proj(projectId), "not_found");
  if (j >= 0 && j < rows.length) { [rows[i], rows[j]] = [rows[j], rows[i]]; }
  await db.tx(async (tx) => { for (const [n, r] of rows.entries()) await tx.exec(sql`UPDATE "ArticleProject" SET "position" = ${n + 1} WHERE "articleId" = ${r.articleId} AND "projectId" = ${projectId}`); });
  return { to: proj(projectId), code: "1", kind: "ok", revalidate: [proj(projectId)] };
}
