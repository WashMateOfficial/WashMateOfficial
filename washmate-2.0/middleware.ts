import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Keep the preview deployable before the owner finishes adding Supabase settings.
  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const rememberDevice = request.cookies.get("wm_remember_device")?.value === "1";
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookieOptions: { maxAge: rememberDevice ? 60 * 60 * 24 * 30 : undefined },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: Parameters<typeof response.cookies.set>[2] }>) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  // Supabase Auth normally RETURNS refresh failures in { error }; it does not
  // necessarily throw them. Handle both forms so a stale browser session is
  // cleared and the visitor can continue as signed out.
  const clearStaleAuthCookies = () => {
    const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
    const authCookieName = `sb-${projectRef}-auth-token`;
    const staleAuthCookies = request.cookies
      .getAll()
      .filter(({ name }) => name === authCookieName || name.startsWith(`${authCookieName}.`));

    staleAuthCookies.forEach(({ name }) => {
      request.cookies.delete(name);
      response.cookies.set(name, "", {
        maxAge: 0,
        path: "/",
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
      });
    });
  };

  const invalidRefreshCodes = new Set([
    "refresh_token_not_found",
    "refresh_token_already_used",
    "invalid_refresh_token",
  ]);

  try {
    const { error } = await supabase.auth.getUser();
    if (error?.code && invalidRefreshCodes.has(error.code)) {
      clearStaleAuthCookies();
    }
    // Other auth errors can be transient (for example, a temporary Auth API
    // outage). Do not turn an optional middleware refresh into a site-wide 500.
    // Protected pages and API routes must still verify the user server-side.
  } catch {
    // Keep the existing cookie on transport/runtime failures and let the request
    // continue. A subsequent server-side authorization check remains authoritative.
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
