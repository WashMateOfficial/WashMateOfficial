const STRIPE_API_BASE = "https://api.stripe.com";
export const STRIPE_V2_API_VERSION = "2026-11-18.endive";

function secretKey() {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (process.env.STRIPE_ENVIRONMENT !== "sandbox" || !key?.startsWith("sk_test_")) {
    throw new Error("WashMate staging requires a Stripe sandbox secret key and STRIPE_ENVIRONMENT=sandbox.");
  }
  return key;
}

export async function stripeRequest<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: "GET" | "POST";
    form?: URLSearchParams;
    json?: Record<string, unknown>;
    idempotencyKey?: string;
    apiVersion?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey()}`,
  };
  if (options.form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (options.json) headers["Content-Type"] = "application/json";
  if (options.apiVersion) headers["Stripe-Version"] = options.apiVersion;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const response = await fetch(`${STRIPE_API_BASE}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.form ? options.form.toString() : options.json ? JSON.stringify(options.json) : undefined,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const stripeError = payload.error as { message?: string; code?: string } | undefined;
    throw new Error(stripeError?.message ?? `Stripe API request failed (${response.status}).`);
  }
  return payload as T;
}

export function stripeForm(values: Record<string, string | number | boolean | null | undefined>) {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) form.set(key, String(value));
  }
  return form;
}
