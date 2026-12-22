type AnalyticsData = Record<string, string | number | boolean>;

declare global {
  interface Window {
    dataLayer?: IArguments[] | Array<Record<string, unknown>>;
    gtag?: (...args: unknown[]) => void;
  }
}

// Only pass explicit, non-identifying dimensions. Never pass API objects,
// addresses, Stripe identifiers, error messages, or customer-written content.
// Google Analytics is optional at runtime: blocked scripts must never interrupt
// account, order, or payment flows.
export function trackEvent(name: string, data?: AnalyticsData): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", name, data ?? {});
      return;
    }

    // Keep events queued for Google Tag Manager if gtag.js is blocked or slow.
    const layer = window.dataLayer ?? (window.dataLayer = []);
    (layer as Array<Record<string, unknown>>).push({ event: name, ...(data ?? {}) });
  } catch {
    // Analytics must not interrupt ordering or payments.
  }
}
