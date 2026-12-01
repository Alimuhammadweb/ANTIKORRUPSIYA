import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_LANG, LANGS } from "@/lib/locales";

// 1) /admin: first gate only; the real session and role checks run on the server in every admin page, server action and API route.
// 2) Public site: the default language (Uzbek Cyrillic, "uz") has NO URL prefix.
//      /uz and /uz/...   -> permanent redirect (308) to the unprefixed URL (query string kept)
//      /uzl /qq /qqc /ru /en (+ paths)  -> unchanged
//      everything else (/, /latest, /article/x ...) -> INTERNAL rewrite to /uz/...; the address bar keeps the clean URL.
//    A rewrite is not a redirect and is not processed by this middleware again, so there is no loop.
const PREFIXED: string[] = LANGS.filter((l) => l !== DEFAULT_LANG);
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (pathname !== "/admin/login" && !req.cookies.get("session")) return NextResponse.redirect(new URL("/admin/login", req.url));
    return NextResponse.next();
  }
  const first = pathname.split("/")[1] ?? "";
  if (first === DEFAULT_LANG) { const url = req.nextUrl.clone(); url.pathname = pathname.slice(DEFAULT_LANG.length + 1) || "/"; return NextResponse.redirect(url, 308); }
  if (PREFIXED.includes(first)) return NextResponse.next();
  const url = req.nextUrl.clone(); url.pathname = `/${DEFAULT_LANG}${pathname === "/" ? "" : pathname}`;
  return NextResponse.rewrite(url);
}
// Not for: API routes, Next.js internals and any path with a file extension (robots.txt, sitemap.xml, icons, /brand/*, uploaded media).
export const config = { matcher: ["/((?!api/|_next/|.*\\..*).*)"] };
