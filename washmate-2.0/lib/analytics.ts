import posthog from "posthog-js";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

const sensitiveProperty = /(^|_)(email|phone|first_name|last_name|full_name|name|address|street|unit|city|state|zip|postal_code|password|token|notes?|card|card_number|amount_cents|price_cents|payment_details|contact|pickup|booking_details)(_|$)/i;

declare global {
  interface Window {
    dataLayer: unknown[];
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
    window.dataLayer = window.dataLayer || [];
    // gtag queues commands in dataLayer while its script is still loading.
    window.gtag = window.gtag || function (...args: unknown[]) { window.dataLayer?.push(args); };
    window.gtag("event", eventName, safeProperties);
    window.dataLayer.push({
      event: eventName,
      ...safeProperties,
      ...(eventName === "purchase" ? {
        ecommerce: {
          transaction_id: safeProperties.transaction_id,
          value: safeProperties.value,
          currency: safeProperties.currency || "USD",
        },
      } : {}),
    });
  }

  if (posthog.__loaded) {
    posthog.capture(eventName, {
      ...safeProperties,
      ...(insertId ? { $insert_id: insertId } : {}),
    });
  }
}
