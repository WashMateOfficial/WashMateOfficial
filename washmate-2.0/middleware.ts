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

  // Refreshes the auth token when needed. Do not remove this call.
  try {
    await supabase.auth.getUser();
  } catch (error) {
    // A revoked, expired, or otherwise missing refresh token should sign this
    // browser out cleanly instead of turning every subsequent request into a 500.
    // Do not hide unrelated auth/network errors.
    const authError = error as { code?: string };
    if (authError?.code !== "refresh_token_not_found") {
      throw error;
    }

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
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
