import posthog from "posthog-js";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

const sensitiveProperty = /^(email|phone|first_name|last_name|full_name|name|address|street|unit|city|state|zip|postal_code|password|token|note|notes|pickup_notes|laundry_notes|card|card_number|amount_cents|price_cents|payment_details)$/i;

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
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
    // GA4 is initialized by GoogleAnalytics; this queue also covers events
    // fired before the external Google tag finishes loading.
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function (...args: unknown[]) { window.dataLayer?.push({ gtagArguments: args }); };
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
