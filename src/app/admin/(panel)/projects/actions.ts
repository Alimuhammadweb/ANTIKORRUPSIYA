"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requirePerm } from "@/lib/auth";
import type { Outcome } from "@/lib/article-save";
import { saveProjectCore, deleteProjectCore, attachArticleCore, detachArticleCore, moveArticleCore } from "@/lib/projects-admin";
const finish = (r: Outcome): never => { for (const p of r.revalidate ?? []) revalidatePath(p); const to = r.to.split("?")[0], q = new URLSearchParams(r.to.split("?")[1] ?? ""); q.delete("ok"); q.delete("e"); q.set(r.kind, r.code); return redirect(`${to}?${q}`); };
export async function saveProject(f: FormData) { return finish(await saveProjectCore(await requirePerm(), f)); }
export async function deleteProject(f: FormData) { return finish(await deleteProjectCore(await requirePerm(), f)); }
export async function attachArticle(f: FormData) { return finish(await attachArticleCore(await requirePerm(), f)); }
export async function detachArticle(f: FormData) { return finish(await detachArticleCore(await requirePerm(), f)); }
export async function moveArticle(f: FormData) { return finish(await moveArticleCore(await requirePerm(), f)); }
