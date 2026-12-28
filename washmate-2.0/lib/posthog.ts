import type posthogType from "posthog-js";

type PostHogClient = typeof posthogType;

let posthogPromise: Promise<PostHogClient | null> | null = null;

/**
 * Load PostHog outside the initial route bundle.
 * The same promise is shared by initialization, event capture, and identity.
 */
export function getPosthog(): Promise<PostHogClient | null> {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token || typeof window === "undefined") return Promise.resolve(null);
  if (posthogPromise) return posthogPromise;

  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

  posthogPromise = new Promise((resolve) => {
    const initialize = () => {
      void import("posthog-js").then(({ default: posthog }) => {
        if (!posthog.__loaded) {
          posthog.init(token, {
            api_host: "/ingest",
            ui_host: host.includes("eu.") ? "https://eu.posthog.com" : "https://us.posthog.com",
            defaults: "2026-08-30",
            capture_pageview: false,
            autocapture: false,
            disable_session_recording: true,
            disable_surveys: true,
            capture_pageleave: true,
            debug: process.env.NODE_ENV === "development",
          });
        }
        resolve(posthog);
      }).catch((error: unknown) => {
        if (process.env.NODE_ENV === "development") {
          console.error("WashMate PostHog failed to load.", error);
        }
        resolve(null);
      });
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    };

    if (idleWindow.requestIdleCallback) {
      idleWindow.requestIdleCallback(initialize, { timeout: 2500 });
    } else {
      window.setTimeout(initialize, 1200);
    }
  });

  return posthogPromise;
}
