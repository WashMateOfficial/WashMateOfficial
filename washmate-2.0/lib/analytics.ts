import { getPosthog } from "./posthog";

type EventProperties = Record<string, string | number | boolean | null | undefined>;

const sensitiveProperty = /(^|_)(email|phone|first_name|last_name|full_name|name|address|street|unit|city|state|zip|postal_code|password|token|notes?|card|card_number|amount_cents|price_cents|payment_details|contact|pickup|booking_details)(_|$)/i;

declare global {
  interface Window {
    gtagDataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

function safeAnalyticsProperties(properties: EventProperties) {
  return Object.fromEntries(Object.entries(properties).filter(([key, value]) =>
    value !== undefined && !sensitiveProperty.test(key)
  ));
}

function sendGA4Event(eventName: string, safeProperties: EventProperties) {
  if (typeof window === "undefined") return;
  window.gtagDataLayer = window.gtagDataLayer || [];
  // Queue direct GA4 commands separately from GTM's own dataLayer.
  window.gtag = window.gtag || function (...args: unknown[]) { window.gtagDataLayer?.push(args); };
  window.gtag("event", eventName, safeProperties);
}

/** Send a GA4-only event after the server has independently confirmed its state. */
export function trackGA4Event(eventName: string, properties: EventProperties = {}) {
  sendGA4Event(eventName, safeAnalyticsProperties(properties));
}

export function trackAnalyticsEvent(eventName: string, properties: EventProperties = {}) {
  const safeProperties = safeAnalyticsProperties(properties);
  sendGA4Event(eventName, safeProperties);

  // GA4 receives the event immediately; PostHog loads asynchronously and shares
  // its initialization promise so early interactions are not discarded.
  void getPosthog().then((posthog) => {
    if (posthog?.__loaded) posthog.capture(eventName, safeProperties);
  });
}
