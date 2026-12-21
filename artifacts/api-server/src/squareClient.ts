import { createHash } from "node:crypto";

const SQUARE_API_VERSION = "2026-11-18";

type SquareEnvironment = "sandbox" | "production";

function squareConfig() {
  const accessToken = process.env["SQUARE_ACCESS_TOKEN"];
  const locationId = process.env["SQUARE_LOCATION_ID"];
  const environment = (process.env["SQUARE_ENVIRONMENT"] ?? "sandbox") as SquareEnvironment;
  if (!accessToken || !locationId) {
    throw new Error("Square checkout is not configured. Set SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID.");
  }
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("SQUARE_ENVIRONMENT must be sandbox or production.");
  }
  return {
    accessToken,
    locationId,
    environment,
    baseUrl: environment === "sandbox"
      ? "https://connect.squareupsandbox.com"
      : "https://connect.squareup.com",
  };
}

async function squareRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const config = squareConfig();
  const response = await fetch(`${config.baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      "Square-Version": SQUARE_API_VERSION,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
  });
  const body = await response.json().catch(() => ({})) as any;
  if (!response.ok || body.errors?.length) {
    const detail = Array.isArray(body.errors)
      ? body.errors.map((error: any) => error.detail ?? error.code).filter(Boolean).join("; ")
      : "";
    throw new Error(`Square API request failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }
  return body as T;
}

export function assertSquareCheckoutConfigured(): void {
  const config = squareConfig();
  if (process.env["NODE_ENV"] === "production") {
    if (config.environment !== "production") {
      throw new Error("Live WashMate checkout requires SQUARE_ENVIRONMENT=production.");
    }
    const webhookKey = process.env["SQUARE_WEBHOOK_SIGNATURE_KEY"];
    const webhookUrl = process.env["SQUARE_WEBHOOK_URL"];
    if (!webhookKey || !webhookUrl) {
      throw new Error("Live Square checkout requires SQUARE_WEBHOOK_SIGNATURE_KEY and SQUARE_WEBHOOK_URL.");
    }
    let parsedWebhookUrl: URL;
    try {
      parsedWebhookUrl = new URL(webhookUrl);
    } catch {
      throw new Error("SQUARE_WEBHOOK_URL must be a valid HTTPS URL.");
    }
    if (parsedWebhookUrl.protocol !== "https:" || parsedWebhookUrl.pathname.replace(/\/$/, "") !== "/api/square/webhook") {
      throw new Error("SQUARE_WEBHOOK_URL must use HTTPS and point to /api/square/webhook.");
    }
  }
}

export async function createSquareOrderCheckoutLink(input: {
  orderId: number;
  totalCents: number;
  redirectUrl: string;
}): Promise<{ squareOrderId: string; checkoutUrl: string }> {
  assertSquareCheckoutConfigured();
  if (!Number.isSafeInteger(input.orderId) || input.orderId <= 0 ||
      !Number.isSafeInteger(input.totalCents) || input.totalCents <= 0) {
    throw new Error("Invalid WashMate order checkout amount or identifier.");
  }
  const { locationId } = squareConfig();
  const response = await squareRequest<{
    payment_link?: { order_id?: string; url?: string };
  }>("/v2/online-checkout/payment-links", {
    method: "POST",
    body: JSON.stringify({
      idempotency_key: `washmate-order-${input.orderId}`,
      order: {
        location_id: locationId,
        reference_id: String(input.orderId),
        line_items: [{
          name: `WashMate laundry pickup — Order #${input.orderId}`,
          quantity: "1",
          base_price_money: { amount: input.totalCents, currency: "USD" },
        }],
      },
      checkout_options: { redirect_url: input.redirectUrl },
      payment_note: `WashMate order #${input.orderId}`,
    }),
  });
  const squareOrderId = response.payment_link?.order_id;
  const checkoutUrl = response.payment_link?.url;
  if (!squareOrderId || !checkoutUrl) {
    throw new Error("Square did not return a payment link and order ID.");
  }
  return { squareOrderId, checkoutUrl };
}

export async function createSquareCustomerUnlockLink(input: {
  userId: string;
  redirectUrl: string;
}): Promise<{ squareOrderId: string; checkoutUrl: string }> {
  assertSquareCheckoutConfigured();
  if (!input.userId.trim()) throw new Error("Invalid customer unlock user.");
  const { locationId } = squareConfig();
  const response = await squareRequest<{
    payment_link?: { order_id?: string; url?: string };
  }>("/v2/online-checkout/payment-links", {
    method: "POST",
    body: JSON.stringify({
      idempotency_key: `wm-unlock-${createHash("sha256").update(input.userId).digest("hex").slice(0, 32)}`,
      order: {
        location_id: locationId,
        reference_id: `unlock:${input.userId}`,
        line_items: [{
          name: "WashMate one-time customer account unlock",
          quantity: "1",
          base_price_money: { amount: 299, currency: "USD" },
        }],
      },
      checkout_options: { redirect_url: input.redirectUrl },
      payment_note: "WashMate one-time customer account unlock",
    }),
  });
  const squareOrderId = response.payment_link?.order_id;
  const checkoutUrl = response.payment_link?.url;
  if (!squareOrderId || !checkoutUrl) {
    throw new Error("Square did not return a payment link and order ID.");
  }
  return { squareOrderId, checkoutUrl };
}

export async function retrieveSquareOrder(orderId: string): Promise<any> {
  return squareRequest<{ order?: any }>(`/v2/orders/${encodeURIComponent(orderId)}`);
}

export async function retrieveSquarePayment(paymentId: string): Promise<any> {
  return squareRequest<{ payment?: any }>(`/v2/payments/${encodeURIComponent(paymentId)}`);
}
