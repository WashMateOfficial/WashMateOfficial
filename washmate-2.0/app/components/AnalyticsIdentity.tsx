"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";
import { createClient } from "../../lib/supabase/client";

export default function AnalyticsIdentity() {
  const pathname = usePathname();

  useEffect(() => {
    // instrumentation-client.ts is the single PostHog initializer for the web app.
    if (!posthog.__loaded) return;

    if (window.location.search.includes("signed_out=1")) {
      posthog.capture("auth_signed_out", { method: "email" });
      posthog.reset();
      window.history.replaceState({}, "", "/auth");
    }

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return;
    const supabase = createClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        posthog.identify(session.user.id);
        if (event === "SIGNED_IN") posthog.capture("auth_signed_in", { method: "email" });
      } else if (event === "SIGNED_OUT") {
        posthog.capture("auth_signed_out", { method: "email" });
        posthog.reset();
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!pathname || !posthog.__loaded) return;
    // Deliberately omit query strings: checkout URLs may contain opaque tokens.
    posthog.capture("$pageview", {
      $current_url: window.location.origin + pathname,
      $pathname: pathname,
    });
  }, [pathname]);

  return null;
}
