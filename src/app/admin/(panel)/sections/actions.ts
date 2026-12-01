"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requirePerm } from "@/lib/auth";
import type { Outcome } from "@/lib/article-save";
import { saveSectionCore, deleteSectionCore } from "@/lib/sections-admin";
const finish = (r: Outcome): never => { for (const p of r.revalidate ?? []) revalidatePath(p); const to = r.to.split("?")[0], q = new URLSearchParams(r.to.split("?")[1] ?? ""); q.delete("ok"); q.delete("e"); q.set(r.kind, r.code); return redirect(`${to}?${q}`); };
// every core re-checks the permission itself; the actions add the session check, cache refresh and redirect
export async function saveSection(f: FormData) { return finish(await saveSectionCore(await requirePerm(), f)); }
export async function deleteSection(f: FormData) { return finish(await deleteSectionCore(await requirePerm(), f)); }
