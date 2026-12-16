import { NextResponse, type NextRequest } from "next/server";

// Optimistic only: sends visitors without a session cookie to sign-in. Every API call still verifies the session and membership.
export function proxy(request: NextRequest) {
  const mode = process.env.AUTH_MODE ?? "session";
  if (mode !== "session" || request.cookies.has("si.session_token") || request.cookies.has("__Secure-si.session_token")) return NextResponse.next();
  const url = new URL("/sign-in", request.url);
  url.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/dashboard/:path*", "/projects/:path*", "/documents/:path*", "/suppliers/:path*", "/procurement/:path*", "/copilot/:path*", "/settings/:path*"],
};
