import posthog from "posthog-js";

const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;

function removeQueryString(value: unknown) {
  if (typeof value !== "string") return value;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value;
  }
}

if (projectToken) {
  posthog.init(projectToken, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
    defaults: "2026-08-30",
    capture_pageview: "history_change",
    autocapture: false,
    disable_session_recording: true,
    capture_pageleave: false,
    before_send: (event) => {
      if (!event?.properties) return event;
      for (const key of ["$current_url", "$referrer", "$initial_current_url", "$initial_referrer"]) {
        if (key in event.properties) {
          event.properties[key] = removeQueryString(event.properties[key]);
        }
      }
      return event;
    },
  });
}
