import posthog from "posthog-js";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

const sensitiveProperty = /(email|phone|name|address|zip|postal|password|token|note|payment|amount|price)/i;

export function trackAnalyticsEvent(eventName: string, properties: EventProperties = {}) {
  const safeProperties = Object.fromEntries(Object.entries(properties).filter(([key, value]) =>
    value !== undefined && !sensitiveProperty.test(key)
  ));
  posthog.capture(eventName, safeProperties);
  if (typeof window !== "undefined") {
    const dataLayer = (window as Window & { dataLayer?: Array<Record<string, unknown>> }).dataLayer;
    dataLayer?.push({ event: eventName, ...safeProperties });
  }
}
