import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/presentation/auth/cookie-config";

const isPublic = (pathname: string) =>
  pathname === "/login" || pathname === "/school-logo/public" || pathname.startsWith("/verify/") || pathname.startsWith("/api/cron/");

/**
 * Edge gate: cheap presence check only (Prisma cannot run on the edge).
 * Real session validation happens in `requireAuth` / `requirePermission`.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (isPublic(pathname) || req.cookies.has(SESSION_COOKIE)) return NextResponse.next();

  // The offline queue must see "signed out", not a redirect to a page that answers 200.
  if (req.method === "POST" && pathname.startsWith("/api/")) {
    return NextResponse.json({ ok: false, error: { code: "UNAUTHENTICATED" } }, { status: 401 });
  }

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icon.svg|icon-maskable.svg|offline).*)"],
};
