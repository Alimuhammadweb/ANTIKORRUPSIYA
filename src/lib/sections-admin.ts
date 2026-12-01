import { db } from "./db";
import { can, type Actor } from "./permissions";
import { slugify } from "./slug";
import { readAllLocales, buildAllSlugs, slugClash } from "./taxonomy";
import type { Outcome } from "./article-save";

const LIST = "/admin/sections";
const fail = (to: string, code: string): Outcome => ({ to, code, kind: "e" });

/** Create / update an editorial section (investigation, public appeals, fact-check, official relations, "Natija bor!", author's tribune ...). Needs taxonomy.manage. */
export async function saveSectionCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "taxonomy.manage")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, back = id ? `${LIST}?edit=${id}` : `${LIST}?new=1`;
  const prev = id ? await db.editorialSection.findUnique({ where: { id } }) : null; if (id && !prev) return fail(LIST, "not_found");
  const names = readAllLocales(f, "name", prev?.names, 120), descriptions = readAllLocales(f, "desc", prev?.descriptions, 600);
  if (!names.uz) return fail(back, "names_required");
  const slugs = buildAllSlugs(f, names, prev?.slugs); if (!slugs) return fail(back, "invalid");
  const others = await db.editorialSection.findMany({ where: id ? { NOT: { id } } : {}, select: { key: true, slugs: true } });
  if (slugClash(slugs, others)) return fail(back, "slug_taken");
  const order = Math.max(0, Math.min(9999, Math.trunc(Number(f.get("order")) || 0))), active = f.get("active") === "on";
  try {
    if (id) await db.editorialSection.update({ where: { id }, data: { names, slugs, descriptions, order, active } });
    else {
      const key = slugify(String(f.get("key") || names.uz)); if (!key) return fail(back, "invalid");
      if (await db.editorialSection.findUnique({ where: { key } })) return fail(back, "slug_taken");
      await db.editorialSection.create({ data: { key, kind: "EDITORIAL", names, slugs, descriptions, order, active } });
    }
  } catch (e) { return fail(back, (e as { code?: string })?.code === "P2002" ? "slug_taken" : "save_failed"); }
  await db.activity.create({ data: { userId: u.id, action: `section ${id ? "updated" : "created"}: ${names.uz}` } });
  return { to: `${LIST}?ok=1`, code: "1", kind: "ok", revalidate: [LIST] };
}

/** Deleting a section only removes its labels from articles (the join rows); the articles themselves are never touched. */
export async function deleteSectionCore(u: Actor, f: FormData): Promise<Outcome> {
  if (!can(u, "taxonomy.manage")) return fail(LIST, "forbidden");
  const id = Number(f.get("id")) || 0, s = await db.editorialSection.findUnique({ where: { id }, include: { _count: { select: { articles: true } } } });
  if (!s) return fail(LIST, "not_found");
  await db.editorialSection.delete({ where: { id } });
  if (await db.editorialSection.count({ where: { id } })) return fail(LIST, "delete_failed");
  await db.activity.create({ data: { userId: u.id, action: `section deleted: ${s.key} (${s._count.articles} articles un-labelled, none deleted)` } });
  return { to: `${LIST}?ok=deleted`, code: "deleted", kind: "ok", revalidate: [LIST] };
}
