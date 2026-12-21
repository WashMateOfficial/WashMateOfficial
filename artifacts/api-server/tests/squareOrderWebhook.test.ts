import express from "express";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  storage: {
    getOrder: vi.fn(),
    markOrderPaymentPaid: vi.fn(),
    markOrderPaymentFailed: vi.fn(),
    getUser: vi.fn(),
    markUnlocked: vi.fn(),
  },
  retrieveSquareOrder: vi.fn(),
  retrieveSquarePayment: vi.fn(),
  notifyClearedWashersOfNewOrder: vi.fn(),
  logger: {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("../src/storage", () => ({ storage: mocks.storage }));
vi.mock("../src/squareClient", () => ({
  retrieveSquareOrder: mocks.retrieveSquareOrder,
  retrieveSquarePayment: mocks.retrieveSquarePayment,
}));
vi.mock("../src/push", () => ({
  notifyClearedWashersOfNewOrder: mocks.notifyClearedWashersOfNewOrder,
}));
vi.mock("../src/lib/logger", () => ({ logger: mocks.logger }));

import { mountSquareOrderWebhook } from "../src/routes/squareOrderWebhook";

const signatureKey = "washmate-square-webhook-test-key";
const webhookUrl = "https://washloop.net/api/square/webhook";
const locationId = "sandbox-location-123";

const originalEnv = {
  signatureKey: process.env.SQUARE_WEBHOOK_SIGNATURE_KEY,
  webhookUrl: process.env.SQUARE_WEBHOOK_URL,
  locationId: process.env.SQUARE_LOCATION_ID,
};

function signBody(body: string) {
  return createHmac("sha256", signatureKey)
    .update(webhookUrl + body, "utf8")
    .digest("base64");
}

async function postWebhook(body: string, signature: string) {
  const app = express();
  mountSquareOrderWebhook(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  try {
    const address = server.address() as AddressInfo;
    return await fetch(`http://127.0.0.1:${address.port}/api/square/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-square-hmacsha256-signature": signature,
      },
      body,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

describe("Square order webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = signatureKey;
    process.env.SQUARE_WEBHOOK_URL = webhookUrl;
    process.env.SQUARE_LOCATION_ID = locationId;

    mocks.retrieveSquarePayment.mockResolvedValue({
      payment: {
        id: "sandbox-payment-1",
        status: "COMPLETED",
        order_id: "sandbox-order-1",
        location_id: locationId,
        amount_money: { amount: 2500, currency: "USD" },
      },
    });
    mocks.retrieveSquareOrder.mockResolvedValue({
      order: {
        id: "sandbox-order-1",
        location_id: locationId,
        reference_id: "123",
        total_money: { amount: 2500, currency: "USD" },
      },
    });
    mocks.storage.getOrder.mockResolvedValue({ id: 123, totalFee: 25 });
    mocks.storage.markOrderPaymentPaid.mockResolvedValue({ id: 123 });
  });

  afterEach(() => {
    if (originalEnv.signatureKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = originalEnv.signatureKey;

    if (originalEnv.webhookUrl === undefined) delete process.env.SQUARE_WEBHOOK_URL;
    else process.env.SQUARE_WEBHOOK_URL = originalEnv.webhookUrl;

    if (originalEnv.locationId === undefined) delete process.env.SQUARE_LOCATION_ID;
    else process.env.SQUARE_LOCATION_ID = originalEnv.locationId;
  });

  it("confirms only a verified completed payment that matches the local order total", async () => {
    const body = JSON.stringify({
      event_id: "sandbox-event-1",
      type: "payment.updated",
      data: { object: { payment: { id: "sandbox-payment-1" } } },
    });

    const response = await postWebhook(body, signBody(body));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(mocks.retrieveSquarePayment).toHaveBeenCalledExactlyOnceWith("sandbox-payment-1");
    expect(mocks.retrieveSquareOrder).toHaveBeenCalledExactlyOnceWith("sandbox-order-1");
    expect(mocks.storage.getOrder).toHaveBeenCalledExactlyOnceWith(123);
    expect(mocks.storage.markOrderPaymentPaid).toHaveBeenCalledExactlyOnceWith(
      123,
      "sandbox-order-1",
      "sandbox-payment-1",
    );
    expect(mocks.notifyClearedWashersOfNewOrder).toHaveBeenCalledExactlyOnceWith(123);
  });

  it("rejects an invalid signature without looking up or changing an order", async () => {
    const body = JSON.stringify({
      type: "payment.updated",
      data: { object: { payment: { id: "sandbox-payment-1" } } },
    });

    const response = await postWebhook(body, "not-a-valid-signature");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Invalid Square signature" });
    expect(mocks.retrieveSquarePayment).not.toHaveBeenCalled();
    expect(mocks.storage.markOrderPaymentPaid).not.toHaveBeenCalled();
  });

  it("does not mark an order paid when the Square amount differs from the local total", async () => {
    mocks.retrieveSquarePayment.mockResolvedValue({
      payment: {
        id: "sandbox-payment-1",
        status: "COMPLETED",
        order_id: "sandbox-order-1",
        location_id: locationId,
        amount_money: { amount: 2400, currency: "USD" },
      },
    });
    const body = JSON.stringify({
      type: "payment.updated",
      data: { object: { payment: { id: "sandbox-payment-1" } } },
    });

    const response = await postWebhook(body, signBody(body));

    expect(response.status).toBe(200);
    expect(mocks.storage.markOrderPaymentPaid).not.toHaveBeenCalled();
    expect(mocks.notifyClearedWashersOfNewOrder).not.toHaveBeenCalled();
  });
});
