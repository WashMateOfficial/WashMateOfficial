import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const siteOrigin = configuredSiteUrl ? new URL(configuredSiteUrl).origin : url.origin;
  const code = url.searchParams.get("code");
  const requestedNext = url.searchParams.get("next") ?? "/account";
  const next = requestedNext.startsWith("/") && !requestedNext.startsWith("//") ? requestedNext : "/account";

  if (!code) {
    return NextResponse.redirect(new URL("/auth?error=oauth_callback_missing_code", siteOrigin));
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("[auth/callback] Supabase code exchange failed:", error.message);
      return NextResponse.redirect(new URL("/auth?error=recovery_link_invalid", siteOrigin));
    }
    return NextResponse.redirect(new URL(next, siteOrigin));
  } catch (error) {
    console.error("[auth/callback] Callback failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.redirect(new URL("/auth?error=oauth_callback_failed", siteOrigin));
  }
}
