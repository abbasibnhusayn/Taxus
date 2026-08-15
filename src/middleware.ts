import { NextResponse, type NextRequest } from "next/server";

// Edge-runtime middleware — an *optimistic* auth check only.
//
// It used to verify the session JWT here, which meant the Edge bundle needed
// the signing key at request time. That is no longer true (the key can live in
// Netlify Blobs, which is Node-only), and it was never the real security
// boundary anyway: every protected page resolves the session properly on the
// server before it reads a single row (see lib/tenant.ts), and every API route
// does the same. Middleware's job is just to skip the wasted render and send
// signed-out visitors straight to the login screen.
//
// It deliberately does NOT redirect visitors *away* from /login and /signup —
// a stale or tampered cookie would bounce them to /app, which would reject the
// session and bounce them back, forever. Those two pages check the session
// themselves and redirect only when it is genuinely valid.
const SESSION_COOKIE_NAME = "taxus_session";

export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const isProtectedRoute = path.startsWith("/app") || path.startsWith("/portal");
  const hasSessionCookie = Boolean(request.cookies.get(SESSION_COOKIE_NAME)?.value);

  if (isProtectedRoute && !hasSessionCookie) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
