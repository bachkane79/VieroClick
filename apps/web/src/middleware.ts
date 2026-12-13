import NextAuth from "next-auth";
import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "@/server/auth/config";

// Edge-safe: build a minimal auth instance from the DB-free config.
const { auth } = NextAuth(authConfig);

function stampRequestId(req: NextRequest) {
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-request-id", requestId);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("x-request-id", requestId);
  return { requestId, requestHeaders, res };
}

// Paths that never consult the session. Handled before the `auth()` wrapper so
// they skip the JWT decrypt entirely:
//   - /api/*  — routes do their own auth (Bearer token or session, see context.ts)
//               and only need the requestId stamped for logging (WP-G1).
//   - /login, /register — render for everyone. We do NOT bounce a "logged-in"
//     visitor to /dashboard here: middleware runs at the edge and can only see
//     the raw JWT, not whether its user still exists (a token can outlive its
//     user after account deletion / a DB wipe). The pages themselves redirect a
//     genuinely signed-in user using a DB-verified session, so a stale token can
//     still reach the sign-in form instead of looping.
//   - "/" — the marketing root, the public marketing page. Matched exactly:
//     a `startsWith` would expose every route under it. `app/page.tsx` sends
//     signed-in visitors on to /dashboard itself, so this stays a pure
//     "anonymous traffic may render `/`" exception and nothing more.
//   - /demo — standalone, seeded workspace with client-side state.
function isSessionFreePath(pathname: string) {
  return (
    pathname.startsWith("/api") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname === "/demo" ||
    pathname === "/demo/rehearsal" ||
    (process.env.NODE_ENV === "development" && pathname === "/demo/project-setup") ||
    pathname === "/"
  );
}

const gated = auth((req) => {
  const { requestId, res } = stampRequestId(req);

  if (!req.auth?.user?.id) {
    const redirectRes = NextResponse.redirect(new URL("/login", req.url));
    redirectRes.headers.set("x-request-id", requestId);
    return redirectRes;
  }

  return res;
});

export default function middleware(req: NextRequest, ctx: unknown) {
  if (isSessionFreePath(req.nextUrl.pathname)) {
    return stampRequestId(req).res;
  }
  return (gated as unknown as (r: NextRequest, c: unknown) => Response)(req, ctx);
}

export const config = {
  // Now includes /api (excluded before) so REST routes get x-request-id too;
  // still excludes static assets/framework internals.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
