import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSquarePlatformAccessToken, squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

type SquarePaymentResponse = {
  payment?: {
    id: string;
    status: string;
    processing_fee?: Array<{ amount_money?: { amount?: number } }>;
  };
};

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const fail = (message: string, status = 400) => NextResponse.json({ error: message, requestId }, { status });
  let checkoutTokenHash: string | null = null;
  let checkoutSessionConsumed = false;
  try {
    const environment = process.env.SQUARE_ENVIRONMENT === "production" ? "production" : "sandbox";
    const host = new URL(request.url).hostname;
    if (host === "washmate-2-0-preview-tpt9.onrender.com" && environment !== "sandbox") return fail("The WashMate preview accepts Sandbox payments only.", 503);
    if (environment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") return fail("Live Square payments are disabled until tax setup and production acceptance testing are complete.", 503);
    if (environment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED !== "true") return fail("Live Square payments are blocked until WashMate's tax treatment and checkout tax configuration are verified.", 503);
    const { user } = await createRequestClient(request);
    const body = await request.json();
    const orderId = String(body.orderId ?? "");
    const sourceId = String(body.sourceId ?? "");
    const checkoutToken = typeof body.checkoutToken === "string" ? body.checkoutToken : "";
    const verificationToken = typeof body.verificationToken === "string" ? body.verificationToken : undefined;
    if (!/^[0-9a-f-]{36}$/i.test(orderId) || sourceId.length < 8 || sourceId.length > 2048) return fail("The payment information is incomplete.");

    const admin = createAdminClient();
    let customerId = user?.id ?? "";
    if (checkoutToken) {
      if (!/^[0-9a-f]{64}$/i.test(checkoutToken)) return fail("This secure checkout link is invalid.", 400);
      checkoutTokenHash = createHash("sha256").update(checkoutToken).digest("hex");
      const { data: checkoutSession, error: tokenError } = await admin.from("square_checkout_sessions")
        .select("customer_id,order_id,expires_at,used_at").eq("token_hash", checkoutTokenHash).maybeSingle();
      if (tokenError || !checkoutSession || checkoutSession.order_id !== orderId
        || checkoutSession.used_at || new Date(checkoutSession.expires_at).getTime() <= Date.now()) {
        return fail("This secure checkout link has expired or was already used. Return to WashMate and start again.", 410);
      }
      if (user && user.id !== checkoutSession.customer_id) return fail("This checkout link belongs to another WashMate account.", 403);
      customerId = checkoutSession.customer_id;
    } else if (!user) {
      return fail("Please sign in before paying.", 401);
    }

    const { data: order, error: orderError } = await admin.from("orders")
      .select("id,order_number,customer_id,provider_id,status,total_cents,subtotal_cents,tax_cents,distance_fee_cents,provider_assigned_at,requested_pickup_window_start,requested_pickup_window_end")
      .eq("id", orderId).eq("customer_id", customerId).maybeSingle();
    if (orderError || !order) return fail("We could not find this booking.", 404);
    if (order.status !== "pending_payment" || !order.provider_id || !order.provider_assigned_at) {
      return fail("This booking is not ready for payment. Please start a new booking.", 409);
    }
    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("id,status,amount_cents,provider_id,payment_provider,square_payment_id")
      .eq("order_id", orderId).eq("customer_id", customerId).maybeSingle();
    if (paymentError || !payment || payment.provider_id !== order.provider_id || payment.payment_provider !== "square") {
      return fail("The secure payment record could not be verified.", 409);
    }
    if (payment.status === "succeeded" && payment.square_payment_id) {
      return NextResponse.json({ success: true, orderId, orderNumber: order.order_number, alreadyPaid: true });
    }
    if (payment.status !== "pending" || payment.amount_cents !== order.total_cents) return fail("This payment is no longer payable.", 409);



    let platformSquare: Awaited<ReturnType<typeof getSquarePlatformAccessToken>>;
    try {
      platformSquare = await getSquarePlatformAccessToken();
    } catch {
      return fail("WashMate's secure Square merchant account is not configured. No payment was taken.", 503);
    }

    const totalCents = Number(order.total_cents);
    const subtotalCents = Number(order.subtotal_cents);
    const taxCents = Number(order.tax_cents ?? 0);
    const distanceFeeCents = Number(order.distance_fee_cents ?? 0);
    const expectedWasherEarningCents = Math.round(subtotalCents * 0.65) + distanceFeeCents;
    if (![totalCents, subtotalCents, taxCents, distanceFeeCents, expectedWasherEarningCents].every(Number.isSafeInteger)
      || totalCents < 1 || subtotalCents < 0 || taxCents < 0 || distanceFeeCents < 0
      || totalCents !== subtotalCents + taxCents + distanceFeeCents
      || expectedWasherEarningCents > totalCents
      || Number(payment.amount_cents) !== totalCents) {
      return fail("The saved WashMate order total is invalid. No payment was taken.", 500);
    }

    if (checkoutTokenHash) {
      const { data: consumed, error: consumeError } = await admin.from("square_checkout_sessions")
        .update({ used_at: new Date().toISOString() }).eq("token_hash", checkoutTokenHash).is("used_at", null)
        .select("token_hash").maybeSingle();
      if (consumeError || !consumed) return fail("This secure checkout link is already being used. Check your order status before trying again.", 409);
      checkoutSessionConsumed = true;
    }

    // Persist the intended WashMate merchant/location before calling Square so
    // a fast webhook can verify the event even if it arrives before this request
    // receives and saves Square's payment response.
    const { error: merchantContextError } = await admin.from("payments").update({
      square_merchant_id: platformSquare.merchantId,
      square_location_id: platformSquare.locationId,
      square_application_fee_cents: 0,
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id).eq("status", "pending");
    if (merchantContextError) return fail("WashMate could not prepare the secure payment record. No payment was taken.", 500);

    let paymentResponse: Response;
    try {
      paymentResponse = await fetch(`${squareApiBase()}/v2/payments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${platformSquare.accessToken}`,
          "Square-Version": "2026-11-18",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          source_id: sourceId,
          idempotency_key: "wm-" + payment.id,
          amount_money: { amount: totalCents, currency: "USD" },
          location_id: platformSquare.locationId,
          reference_id: payment.id,
          buyer_email_address: user?.email ?? undefined,
          autocomplete: true,
          ...(verificationToken ? { verification_token: verificationToken } : {}),
          note: "WashMate order #" + order.order_number,
        }),
        cache: "no-store",
      });
    } catch {
      // The request may have reached Square. Keep the idempotency key and token
      // consumed, and send the customer to the status page rather than retrying a charge.
      return NextResponse.json({ processing: true, orderId, orderNumber: order.order_number }, { status: 202 });
    }

    const result = await paymentResponse.json().catch(() => ({})) as SquarePaymentResponse;
    if (!paymentResponse.ok || !result.payment?.id) {
      if (checkoutTokenHash && checkoutSessionConsumed) {
        await admin.from("square_checkout_sessions").update({ used_at: null }).eq("token_hash", checkoutTokenHash);
      }
      await Promise.all([
        admin.from("payments").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", payment.id).eq("status", "pending"),
        admin.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", orderId).eq("status", "pending_payment"),
        admin.rpc("wm_release_pickup_window_hold", { p_order_id: orderId }),
      ]);
      return fail("Square could not complete this payment. No order was confirmed. Please start a new booking.", 402);
    }

    const squarePayment = result.payment;
    const processingFeeCents = (squarePayment.processing_fee ?? [])
      .reduce((sum, fee) => sum + Number(fee.amount_money?.amount ?? 0), 0);
    const completed = squarePayment.status === "COMPLETED";
    const { error: saveError } = await admin.from("payments").update({
      square_payment_id: squarePayment.id,
      square_merchant_id: platformSquare.merchantId,
      square_location_id: platformSquare.locationId,
      square_application_fee_cents: 0,
      square_processing_fee_cents: processingFeeCents,
      status: completed ? "succeeded" : "pending",
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id);
    if (saveError) return NextResponse.json({ processing: true, orderId, orderNumber: order.order_number }, { status: 202 });

    if (completed) {
      const [{ error: orderUpdateError }, { error: holdError }] = await Promise.all([
        admin.from("orders").update({ status: "pickup_scheduled", pickup_window_start: order.requested_pickup_window_start, pickup_window_end: order.requested_pickup_window_end, updated_at: new Date().toISOString() })
          .eq("id", orderId).eq("customer_id", customerId).eq("status", "pending_payment"),
        admin.from("pickup_window_holds").update({
          status: "confirmed", confirmed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq("order_id", orderId).eq("customer_id", customerId).eq("status", "held"),
      ]);
      if (orderUpdateError || holdError) return NextResponse.json({ processing: true, orderId, orderNumber: order.order_number }, { status: 202 });
      const { error: earningError } = await admin.rpc("wm_create_contractor_earning_for_paid_order", {
        p_order_id: orderId,
      });
      if (earningError) return NextResponse.json({ processing: true, orderId, orderNumber: order.order_number }, { status: 202 });
    }
    return NextResponse.json({ success: completed, processing: !completed, orderId, orderNumber: order.order_number, paymentStatus: squarePayment.status });
  } catch (error) {
    console.error(JSON.stringify({ event: "washmate_square_payment_failed", requestId, errorType: error instanceof Error ? error.name : "UnknownError" }));
    return NextResponse.json({ processing: true, requestId }, { status: 202 });
  }
}
