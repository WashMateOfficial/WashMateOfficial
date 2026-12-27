import posthog from "posthog-js";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

const sensitiveProperty = /(^|_)(email|phone|first_name|last_name|full_name|name|address|street|unit|city|state|zip|postal_code|password|token|notes?|card|card_number|amount_cents|price_cents|payment_details|contact|pickup|booking_details)(_|$)/i;

declare global {
  interface Window {
    gtagDataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function trackAnalyticsEvent(eventName: string, properties: EventProperties = {}) {
  const safeProperties = Object.fromEntries(Object.entries(properties).filter(([key, value]) =>
    value !== undefined && !sensitiveProperty.test(key)
  ));
  const insertId = eventName === "purchase" && typeof safeProperties.transaction_id === "string"
    ? `washmate-purchase-${safeProperties.transaction_id}`
    : undefined;

  if (typeof window !== "undefined") {
    window.gtagDataLayer = window.gtagDataLayer || [];
    // gtag queues commands in gtagDataLayer while its script is still loading.
    window.gtag = window.gtag || function (...args: unknown[]) { window.gtagDataLayer?.push(args); };
    // GA4 is the sole app-event sender. Do not also emit the same event as a
    // GTM custom event, which can cause duplicate GA4 events when GTM maps it.
    window.gtag("event", eventName, safeProperties);
  }

  if (posthog.__loaded) {
    posthog.capture(eventName, {
      ...safeProperties,
      ...(insertId ? { $insert_id: insertId } : {}),
    });
  }
}
