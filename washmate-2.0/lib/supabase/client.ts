import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }

  const rememberDevice = typeof document !== "undefined" && document.cookie.split(";").some((part) => part.trim() === "wm_remember_device=1");
  return createBrowserClient(supabaseUrl, supabaseAnonKey, { cookieOptions: { maxAge: rememberDevice ? 60 * 60 * 24 * 30 : undefined } });
}
