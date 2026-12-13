import posthog from "posthog-js";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

const sensitiveProperty = /(email|phone|name|address|zip|postal|password|token|note|payment|amount|price)/i;

function analyticsEnvironment(): string {
  return process.env.NEXT_PUBLIC_APP_ENV?.trim() ||
    (process.env.NODE_ENV === "production" ? "production" : "development");
}

export function trackAnalyticsEvent(eventName: string, properties: EventProperties = {}) {
  const safeProperties = Object.fromEntries(Object.entries({
    ...properties,
    app_environment: analyticsEnvironment(),
  }).filter(([key, value]) =>
    value !== undefined && !sensitiveProperty.test(key)
  ));

  try {
    posthog.capture(eventName, safeProperties);
  } catch {
    // Analytics must never interrupt a customer action.
  }

  if (typeof window !== "undefined") {
    try {
      const dataLayer = (window as Window & { dataLayer?: Array<Record<string, unknown>> }).dataLayer;
      dataLayer?.push({ event: eventName, ...safeProperties });
    } catch {
      // A blocked tag manager must not interrupt the booking flow.
    }
  }
}

export function getAnalyticsSessionId(): string | undefined {
  try {
    return posthog.get_session_id() ?? undefined;
  } catch {
    return undefined;
  }
}
