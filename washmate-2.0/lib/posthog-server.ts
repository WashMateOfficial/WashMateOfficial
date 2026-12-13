type ServerEventProperties = Record<string, string | number | boolean | null | undefined>;

export async function captureServerAnalyticsEvent(
  event: string,
  distinctId: string,
  properties: ServerEventProperties = {},
): Promise<void> {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com").trim().replace(/\/+$/, "");
  if (!token || !distinctId) return;

  const safeProperties = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );
  try {
    const response = await fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event,
        distinct_id: distinctId,
        properties: safeProperties,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      console.warn("WashMate analytics capture was rejected", { event, status: response.status });
    }
  } catch {
    // Analytics must never delay or fail a checkout, payment, or webhook.
    console.warn("WashMate analytics capture was unavailable", { event });
  }
}
