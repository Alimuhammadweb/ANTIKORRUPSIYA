import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "crypto";
import { db, sql } from "./db";
import type { User } from "./types";
import { can, type Perm, type Role } from "./permissions";
export { hashPassword } from "./auth-hash";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export const verifyPassword = (pw: string, stored: string) => {
  const [s, h] = stored.split(":"); if (!s || !h) return false;
  const a = Buffer.from(h, "hex"), b = scryptSync(pw, s, 64);
  return a.length === b.length && timingSafeEqual(a, b);
};
const DUMMY = `${"0".repeat(32)}:${"0".repeat(128)}`; // constant-ish work when the email is unknown
export async function startSession(email: string, password: string) {
  const u = await db.maybe<User>(sql`SELECT * FROM "User" WHERE "email" = ${email.toLowerCase().trim()}`);
  const ok = verifyPassword(password, u?.passwordHash ?? DUMMY);
  if (!u || !u.active || !ok) return false;
  const token = randomBytes(32).toString("hex");
  await db.exec(sql`INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES (${sha(token)}, ${u.id}, ${new Date(Date.now() + 7 * 864e5)})`);
  await db.exec(sql`DELETE FROM "Session" WHERE "expiresAt" < ${new Date()}`); // housekeeping
  (await cookies()).set("session", token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 7 * 86400 });
  return true;
}
export async function endSession() {
  const c = await cookies(); const t = c.get("session")?.value;
  if (t) await db.exec(sql`DELETE FROM "Session" WHERE "tokenHash" = ${sha(t)}`);
  c.delete("session");
}
export async function currentUser() {
  const t = (await cookies()).get("session")?.value; if (!t) return null;
  const s = await db.maybe<User & { expiresAt: Date }>(sql`SELECT u.*, s."expiresAt" FROM "Session" s JOIN "User" u ON u."id" = s."userId" WHERE s."tokenHash" = ${sha(t)}`);
  if (!s || s.expiresAt <= new Date() || !s.active) return null;
  const user: Partial<typeof s> = { ...s }; delete user.expiresAt; return user as User; // never hand the session expiry on as part of the user
}
export type Staff = User;
/** Server-side gate for pages and server actions. Not signed in: redirect to login. Signed in without the permission: throws. */
export async function requirePerm(p?: Perm): Promise<Staff> {
  const u = await currentUser();
  if (!u) redirect("/admin/login");
  if (p && !can(u, p)) throw new Error("Forbidden");
  return u;
}
/** Same gate for API routes: returns a user or null, never redirects. */
export async function apiUser(p?: Perm): Promise<Staff | null> {
  const u = await currentUser();
  return u && (!p || can(u, p)) ? u : null;
}
/** CSRF guard for the admin API routes that change data: a browser always sends Origin on cross-site POSTs, so a request whose Origin is not this site is refused.
 *  (Server actions are already protected by Next.js's own Origin check; the session cookie is SameSite=Lax HttpOnly.) Requests without Origin (curl, server to server) are decided by the session alone. */
export function sameOrigin(req: Request): boolean {
  const o = req.headers.get("origin"); if (!o) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host"); try { return new URL(o).host === host; } catch { return false; }
}
export type { Role };
