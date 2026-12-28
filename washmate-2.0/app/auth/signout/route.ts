import { NextResponse } from "next/server";
import { createClient } from "../../../lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });

  const response = NextResponse.redirect(new URL("/auth?signed_out=1", request.url), { status: 303 });
  response.headers.set("Cache-Control", "no-store, max-age=0");
  response.cookies.set("wm_remember_device", "", {
    path: "/",
    maxAge: 0,
    expires: new Date(0),
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  // A failed remote sign-out must not strand this browser on a stale session.
  // Clear only this project's local SSR auth cookie; never touch other projects.
  if (error) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (supabaseUrl) {
      const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
      const authCookieName = `sb-${projectRef}-auth-token`;
      const existingAuthCookies = request.headers.get("cookie") ?? "";
      const cookieNames = existingAuthCookies
        .split(";")
        .map((part) => part.trim().split("=")[0])
        .filter((name) => name === authCookieName || name.startsWith(`${authCookieName}.`));
      const namesToClear = new Set([authCookieName, ...cookieNames]);

      namesToClear.forEach((name) => {
        response.cookies.set(name, "", {
          path: "/",
          maxAge: 0,
          expires: new Date(0),
          httpOnly: true,
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
        });
      });
    }
  }

  return response;
}
