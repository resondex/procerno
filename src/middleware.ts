import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { DEV_COOKIE, devToken } from "@/lib/dev_gate";

const PROTECTED_PREFIXES = ["/app", "/projects", "/admin"];

// Dev site only (DEV_PASSWORD set on the deployment, never on live): one fixed password,
// not tied to an email. Every page and API route is refused without the gate cookie; the
// deployment runs with app sign-in off, so the cookie holder is the owner of every tracker.

const AUTH_PATHS = ["/app", "/projects", "/admin", "/login", "/auth"];

export async function middleware(request: NextRequest) {
  const devPassword = process.env.DEV_PASSWORD;
  if (devPassword) {
    const p = request.nextUrl.pathname;
    if (p === "/dev-login" || p === "/api/dev-login") return NextResponse.next();
    const ok = request.cookies.get(DEV_COOKIE)?.value === (await devToken(devPassword));
    if (ok) return NextResponse.next();
    if (p.startsWith("/api/")) return NextResponse.json({ error: "dev site locked" }, { status: 401 });
    return NextResponse.redirect(new URL("/dev-login", request.url));
  }
  // Live: only the pages below ever reach the sign-in check, as before.
  const here = request.nextUrl.pathname;
  if (!AUTH_PATHS.some((a) => here === a || here.startsWith(`${a}/`))) return NextResponse.next();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.next(); // auth disabled

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some(
    (p) => path === p || path.startsWith(`${p}/`)
  );
  if (!user && isProtected) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (user && path === "/login") {
    return NextResponse.redirect(new URL("/app", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
