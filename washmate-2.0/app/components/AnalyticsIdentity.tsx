"use client";

import { useEffect } from "react";
import posthog from "posthog-js";
import { createClient } from "../../lib/supabase/client";

export default function AnalyticsIdentity() {
  useEffect(() => {
    const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
    const apiHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    if (!projectToken || !apiHost) return;

    // PostHog is initialized once in instrumentation-client.ts, before React mounts.
    if (window.location.search.includes("signed_out=1")) {
      posthog.capture("auth_signed_out", { method: "email" });
      posthog.reset();
      window.history.replaceState({}, "", "/auth");
    }

    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) return;

    const supabase = createClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        posthog.identify(session.user.id);
        if (event === "SIGNED_IN") {
          const createdAt = Date.parse(session.user.created_at ?? "");
          const ageMs = Date.now() - createdAt;
          const isNewAccount = Number.isFinite(createdAt) && ageMs >= 0 && ageMs <= 15 * 60 * 1000;
          const method = String(session.user.app_metadata?.provider ?? "unknown");
          if (isNewAccount) {
            posthog.capture("customer_signup_completed", {
              method,
              $insert_id: `washmate-signup-${session.user.id}`,
            });
          }
          posthog.capture("auth_signed_in", { method });
        }
      } else if (event === "SIGNED_OUT") {
        posthog.capture("auth_signed_out", { method: "unknown" });
        posthog.reset();
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  return null;
}
