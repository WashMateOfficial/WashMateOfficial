"use client";

import { useEffect } from "react";
import posthog from "posthog-js";
import { createClient } from "../../lib/supabase/client";

export default function AnalyticsIdentity() {
  useEffect(() => {
    const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
    const apiHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    if (!projectToken || !apiHost) return;

    // Initialize once before sending identity or authentication events.
    posthog.init(projectToken, {
      api_host: apiHost,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: true,
      person_profiles: "identified_only",
    });

    if (window.location.search.includes("signed_out=1")) {
      posthog.capture("auth_signed_out", { method: "email" });
      posthog.reset();
      window.history.replaceState({}, "", "/auth");
    }

    // Analytics can still initialize when Supabase auth configuration is absent.
    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) return;

    const supabase = createClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        posthog.identify(session.user.id);
        if (event === "SIGNED_IN") {
          posthog.capture("auth_signed_in", { method: "email" });
        }
      } else if (event === "SIGNED_OUT") {
        posthog.capture("auth_signed_out", { method: "email" });
        posthog.reset();
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  return null;
}
