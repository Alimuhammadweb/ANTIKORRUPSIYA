import { z } from "zod";
import type { Lang } from "@prisma/client";
import { db } from "./db";
import { LANGS } from "./locales";
import { can, type Actor } from "./permissions";
import { slugify } from "./slug";
import type { Outcome } from "./article-save";

const LIST = "/admin/projects";
const fail = (to: string, code: string): Outcome => ({ to, code, kind: "e" });
const isUnique = (e: unknown) => (e as { code?: string })?.code === "P2002";
const Version = z.object({ title: z.string().trim().max(200), slug: z.string().trim().max(100), description: z.string().trim().max(2000), seoTitle: z.string().trim().max(200), seoDescription: z.string().trim().max(400) });

/** Create / update a special project with its language versions. A language with neither title nor slug has no version. Needs article.editAny (editors and above). */
export async function saveProjectCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "article.editAny")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, back = id ? `${LIST}/${id}` : `${LIST}/new`;
  const prev = id ? await db.specialProject.findUnique({ where: { id }, include: { translations: true } }) : null; if (id && !prev) return fail(LIST, "not_found");
  const status = f.get("status") === "PUBLISHED" ? "PUBLISHED" : "DRAFT", coverId = Number(f.get("coverId")) || null;
  if (coverId && !(await db.media.findFirst({ where: { id: coverId, kind: "IMAGE" }, select: { id: true } }))) return fail(back, "invalid");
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
  for (const v of versions) if (await db.specialProjectTranslation.findFirst({ where: { lang: v.lang, slug: v.slug, ...(id ? { NOT: { projectId: id } } : {}) } })) return fail(back, "slug_taken");
  const now = new Date();
  try {
    const saved = await db.$transaction(async (tx) => {
      const data = { status, coverId, publishedAt: status === "PUBLISHED" ? prev?.publishedAt ?? now : prev?.publishedAt ?? null } as const;
      let key = prev?.key ?? slugify(versions.find((v) => v.lang === "uz")?.title ?? versions[0].title) ?? "project";
      if (!prev) { if (await tx.specialProject.findUnique({ where: { key } })) key = `${key}-${now.getTime().toString(36).slice(-4)}`; }
      const p = prev ? await tx.specialProject.update({ where: { id }, data }) : await tx.specialProject.create({ data: { ...data, key } });
      await tx.specialProjectTranslation.deleteMany({ where: { projectId: p.id, lang: { notIn: versions.map((v) => v.lang) } } });
      for (const v of versions) await tx.specialProjectTranslation.upsert({ where: { projectId_lang: { projectId: p.id, lang: v.lang } }, update: v, create: { ...v, projectId: p.id } });
      await tx.activity.create({ data: { userId: u.id, action: `project ${prev ? "updated" : "created"}: ${v0(versions)} (${status})` } });
      return p;
    });
    return { to: `${LIST}/${saved.id}?ok=1`, code: "1", kind: "ok", revalidate: [LIST, `${LIST}/${saved.id}`] };
  } catch (e) { return fail(back, isUnique(e) ? "slug_taken" : "save_failed"); }
}
const v0 = (v: { title: string }[]) => v[0].title.slice(0, 80);

/** Deleting a project removes the project, its language versions and the links to articles. Articles and media are never deleted (needs article.delete). */
export async function deleteProjectCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "article.delete")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, p = await db.specialProject.findUnique({ where: { id }, include: { _count: { select: { articles: true } } } });
  if (!p) return fail(LIST, "not_found");
  await db.specialProject.delete({ where: { id } });
  if (await db.specialProject.count({ where: { id } })) return fail(LIST, "delete_failed");
  await db.activity.create({ data: { userId: u.id, action: `project deleted: ${p.key} (${p._count.articles} articles un-linked, none deleted)` } });
  return { to: `${LIST}?ok=deleted`, code: "deleted", kind: "ok", revalidate: [LIST] };
}

const proj = (id: number) => `${LIST}/${id}`;
/** Attach an article to a project (appended at the end). Repeating it changes nothing. */
export async function attachArticleCore(u: Actor, f: FormData): Promise<Outcome> {
  const projectId = Number(f.get("projectId")) || 0, articleId = Number(f.get("articleId")) || 0;
  if (!can(u, "article.editAny")) return fail(proj(projectId), "forbidden");
  const [p, a] = await Promise.all([db.specialProject.findUnique({ where: { id: projectId }, select: { id: true } }), db.article.findUnique({ where: { id: articleId }, select: { id: true } })]);
  if (!p || !a) return fail(LIST, "not_found");
  const last = await db.articleProject.aggregate({ where: { projectId }, _max: { position: true } });
  try { await db.articleProject.create({ data: { projectId, articleId, position: (last._max.position ?? 0) + 1 } }); } catch (e) { if (!isUnique(e)) return fail(proj(projectId), "save_failed"); }
  return { to: `${proj(projectId)}?ok=attached`, code: "attached", kind: "ok", revalidate: [proj(projectId)] };
}
export async function detachArticleCore(u: Actor, f: FormData): Promise<Outcome> {
  const projectId = Number(f.get("projectId")) || 0, articleId = Number(f.get("articleId")) || 0;
  if (!can(u, "article.editAny")) return fail(proj(projectId), "forbidden");
  await db.articleProject.deleteMany({ where: { projectId, articleId } });
  return { to: `${proj(projectId)}?ok=detached`, code: "detached", kind: "ok", revalidate: [proj(projectId)] };
}
/** Move one article up or down inside the project; positions are re-numbered 1..n so the order is always unambiguous. */
export async function moveArticleCore(u: Actor, f: FormData): Promise<Outcome> {
  const projectId = Number(f.get("projectId")) || 0, articleId = Number(f.get("articleId")) || 0, dir = f.get("dir") === "up" ? -1 : 1;
  if (!can(u, "article.editAny")) return fail(proj(projectId), "forbidden");
  const rows = await db.articleProject.findMany({ where: { projectId }, orderBy: [{ position: "asc" }, { articleId: "asc" }], select: { articleId: true } });
  const i = rows.findIndex((r) => r.articleId === articleId), j = i + dir; if (i < 0) return fail(proj(projectId), "not_found");
  if (j >= 0 && j < rows.length) { [rows[i], rows[j]] = [rows[j], rows[i]]; }
  await db.$transaction(rows.map((r, n) => db.articleProject.update({ where: { articleId_projectId: { articleId: r.articleId, projectId } }, data: { position: n + 1 } })));
  return { to: proj(projectId), code: "1", kind: "ok", revalidate: [proj(projectId)] };
}
