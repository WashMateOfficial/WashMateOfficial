"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { getPosthog } from "../../lib/posthog";
import { createClient } from "../../lib/supabase/client";

export default function AnalyticsIdentity() {
  const pathname = usePathname();

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void getPosthog().then((posthog) => {
      if (!active || !posthog?.__loaded) return;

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
      unsubscribe = () => subscription.unsubscribe();
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (pathname) {
      void getPosthog().then((posthog) => {
        if (!active || !posthog?.__loaded) return;
        // Deliberately omit query strings: checkout URLs may contain opaque tokens.
        posthog.capture("$pageview", {
          $current_url: window.location.origin + pathname,
          $pathname: pathname,
        });
      });
    }
    return () => { active = false; };
  }, [pathname]);

  return null;
}
