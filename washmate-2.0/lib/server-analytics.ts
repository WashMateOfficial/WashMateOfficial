type AnalyticsProperties = Record<string, string | number | boolean | null | undefined>;

const privateProperty = /(^|_)(email|phone|first_name|last_name|full_name|name|address|street|unit|city|state|zip|postal_code|password|token|notes?|card|card_number|amount_cents|price_cents|payment_details|contact|pickup|booking_details)(_|$)/i;

/**
 * Best-effort server-side PostHog capture. Analytics outages must never fail
 * payment confirmation or Square webhook processing.
 */
export async function captureServerAnalyticsEvent(
  event: string,
  distinctId: string,
  properties: AnalyticsProperties,
  insertId?: string,
  eventTimestamp?: string,
) {
  const apiKey = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!apiKey || !distinctId) return;

  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com").replace(/\/+$/, "");
  const safeProperties = Object.fromEntries(
    Object.entries(properties).filter(([key, value]) => value !== undefined && !privateProperty.test(key)),
  );

  try {
    const response = await fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        event,
        distinct_id: distinctId,
        ...(eventTimestamp && Number.isFinite(Date.parse(eventTimestamp))
          ? { timestamp: new Date(eventTimestamp).toISOString() }
          : {}),
        properties: {
          ...safeProperties,
          ...(insertId ? { $insert_id: insertId } : {}),
          $process_person_profile: false,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      console.warn("WashMate analytics capture returned a non-success response.");
    }
  } catch {
    // Deliberately swallow telemetry errors so a successful payment stays successful.
    console.warn("WashMate analytics capture was unavailable.");
  }
}
