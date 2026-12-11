import posthog from "posthog-js";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

export function trackAnalyticsEvent(eventName: string, properties: EventProperties = {}) {
  // Keep the same privacy-safe event taxonomy in GA4 and PostHog.
  posthog.capture(eventName, properties);
  if (typeof window !== "undefined" && typeof window.gtag === "function") {
    const safeProperties = Object.fromEntries(Object.entries(properties).filter(([key, value]) =>
      value !== undefined && !/(email|phone|name|address|zip|postal|password|token|note|payment|amount|price)/i.test(key)
    ));
    window.gtag("event", eventName, safeProperties);
  }
}
