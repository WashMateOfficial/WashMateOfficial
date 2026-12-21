import {
  createSquareOrderCheckoutLink,
  retrieveSquareOrder,
  retrieveSquarePayment,
} from "../../artifacts/api-server/src/squareClient";

const accessToken = process.env["SQUARE_ACCESS_TOKEN"];
const locationId = process.env["SQUARE_LOCATION_ID"];

if (!accessToken || !locationId) {
  console.log(
    "SKIPPED: Set the GitHub Actions secrets SQUARE_SANDBOX_ACCESS_TOKEN and SQUARE_SANDBOX_LOCATION_ID to run the Square sandbox checkout test.",
  );
  process.exit(0);
}

if (process.env["SQUARE_ENVIRONMENT"] !== "sandbox") {
  throw new Error("Refusing to run: SQUARE_ENVIRONMENT must be explicitly set to sandbox.");
}

const baseUrl = "https://connect.squareupsandbox.com";
const squareVersion = "2026-11-18";
const testId = Date.now().toString();
const localTestOrderId = Number(testId);
const amountCents = 100;
const refundIdempotencyKey = `washmate-sbx-refund-${testId}`;

async function squareApi<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Square-Version": squareVersion,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    errors?: Array<{ detail?: string; code?: string }>;
    [key: string]: unknown;
  };
  if (!response.ok || payload.errors?.length) {
    const details = payload.errors
      ?.map((error) => error.detail ?? error.code)
      .filter(Boolean)
      .join("; ");
    throw new Error(`Square Sandbox request failed (${response.status})${details ? `: ${details}` : ""}`);
  }
  return payload as T;
}

async function refundSandboxPayment(paymentId: string) {
  return squareApi<{ refund?: { id?: string; status?: string } }>("/v2/refunds", {
    idempotency_key: refundIdempotencyKey,
    payment_id: paymentId,
    amount_money: { amount: amountCents, currency: "USD" },
    reason: "WashMate automated sandbox checkout test cleanup",
  });
}

async function main() {
  let paymentId: string | undefined;
  let refunded = false;

  try {
    const checkout = await createSquareOrderCheckoutLink({
      orderId: localTestOrderId,
      totalCents: amountCents,
      redirectUrl: `https://example.com/washmate-sandbox-return?test=${testId}`,
    });

    const checkoutUrl = new URL(checkout.checkoutUrl);
    if (checkoutUrl.protocol !== "https:") {
      throw new Error("Square returned a checkout URL that is not HTTPS.");
    }

    const paymentResponse = await squareApi<{
      payment?: { id?: string; status?: string; order_id?: string; location_id?: string };
    }>("/v2/payments", {
      idempotency_key: `washmate-sbx-pay-${testId}`,
      source_id: "cnon:card-nonce-ok",
      amount_money: { amount: amountCents, currency: "USD" },
      location_id: locationId,
      order_id: checkout.squareOrderId,
      autocomplete: true,
      note: `WashMate sandbox checkout test ${testId}`,
    });

    paymentId = paymentResponse.payment?.id;
    if (!paymentId) throw new Error("Square Sandbox did not return a payment ID.");

    const [paymentResult, orderResult] = await Promise.all([
      retrieveSquarePayment(paymentId),
      retrieveSquareOrder(checkout.squareOrderId),
    ]);

    const payment = paymentResult.payment;
    const order = orderResult.order;
    if (
      payment?.id !== paymentId ||
      payment?.status !== "COMPLETED" ||
      payment?.order_id !== checkout.squareOrderId ||
      payment?.location_id !== locationId ||
      payment?.amount_money?.amount !== amountCents ||
      payment?.amount_money?.currency !== "USD"
    ) {
      throw new Error("Square Sandbox payment verification did not match the test order.");
    }
    if (
      order?.id !== checkout.squareOrderId ||
      order?.location_id !== locationId ||
      order?.state !== "COMPLETED" ||
      order?.total_money?.amount !== amountCents ||
      order?.total_money?.currency !== "USD"
    ) {
      throw new Error("Square Sandbox order verification did not match the test payment.");
    }

    const refund = await refundSandboxPayment(paymentId);
    if (refund.refund?.status !== "COMPLETED") {
      throw new Error("Square Sandbox test payment was created, but its cleanup refund did not complete.");
    }
    refunded = true;

    console.log(
      JSON.stringify({
        result: "PASSED",
        environment: "sandbox",
        checkoutLinkCreated: true,
        paymentCompleted: true,
        orderCompleted: true,
        refundCompleted: true,
        amount: "USD 1.00",
      }),
    );
  } finally {
    if (paymentId && !refunded) {
      try {
        const cleanup = await refundSandboxPayment(paymentId);
        if (cleanup.refund?.status === "COMPLETED") {
          console.log("Cleanup: sandbox payment refunded.");
        } else {
          console.error("Cleanup warning: Square did not confirm the sandbox refund.");
        }
      } catch (error) {
        console.error(
          "Cleanup warning: could not confirm the sandbox refund:",
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }
}

await main();
