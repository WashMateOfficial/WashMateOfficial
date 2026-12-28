import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function getCheckoutContext(token: string) {
  if (!/^[0-9a-f]{64}$/i.test(token)) throw new Error("This checkout link is invalid.");
  const db = createAdminClient();
  const { data: link, error: linkError } = await db.from("payment_checkout_sessions")
    .select("order_id,customer_id,expires_at,used_at")
    .eq("token_hash", hashToken(token)).maybeSingle();
  if (linkError || !link || new Date(link.expires_at).getTime() <= Date.now()) throw new Error("This checkout link has expired.");
  if (link.used_at) throw new Error("This checkout link has already been used.");
  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    db.from("orders").select("id,order_number,customer_id,provider_id,status,subtotal_cents,distance_fee_cents,tax_cents,total_cents,tip_cents,booking_details,is_test")
      .eq("id", link.order_id).eq("customer_id", link.customer_id).maybeSingle(),
    db.from("payments").select("id,status,provider_id,payment_provider,amount_cents,tip_cents,stripe_checkout_session_id,is_test")
      .eq("order_id", link.order_id).eq("customer_id", link.customer_id).maybeSingle(),
  ]);
  if (orderError || paymentError || !order || !payment) throw new Error("The order could not be found.");
  if (order.status !== "pending_payment" || !order.provider_id || payment.provider_id !== order.provider_id || payment.status !== "pending" || payment.payment_provider !== "stripe") {
    throw new Error("This order is not ready for Stripe checkout.");
  }
  if (Boolean(order.is_test) !== Boolean(payment.is_test)) throw new Error("This order has a test-payment classification mismatch. Checkout is blocked.");
  return { db, link, order, payment };
}

export async function GET(request: Request) {
  try {
    const token = new URL(request.url).searchParams.get("token") ?? "";
    const { order } = await getCheckoutContext(token);
    if (order.tax_cents > 0) throw new Error("Stripe tax collection is not enabled for this staging checkout yet.");
    const baseCents = Math.max(0, order.total_cents);
    const subtotalCents = Math.max(0, order.subtotal_cents);
    return NextResponse.json({
      orderNumber: order.order_number,
      subtotalCents,
      distanceFeeCents: Math.max(0, order.distance_fee_cents ?? 0),
      taxCents: Math.max(0, order.tax_cents ?? 0),
      baseCents,
      tipOptions: [0, 10, 15, 20].map((percent) => ({
        percent,
        amountCents: percent === 0 ? 0 : Math.round(subtotalCents * percent / 100),
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Checkout is unavailable." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!webhookSecret?.startsWith("whsec_")) {
      return NextResponse.json({ error: "Stripe sandbox checkout is not fully configured yet. Please try again later." }, { status: 503 });
    }
    const body = await request.json().catch(() => null);
    const token = typeof body?.token === "string" ? body.token : "";
    const tipCents = Number(body?.tipCents ?? 0);
    const { db, link, order, payment } = await getCheckoutContext(token);
    const holdNow = new Date().toISOString();
    const holdExpiry = new Date(Date.now() + 40 * 60 * 1000).toISOString();
    const { data: activeHold, error: holdError } = await db.from("pickup_window_holds")
      .update({ expires_at: holdExpiry, updated_at: holdNow })
      .eq("order_id", order.id).eq("status", "held").gt("expires_at", holdNow)
      .select("order_id").maybeSingle();
    if (holdError) throw holdError;
    if (!activeHold) {
      return NextResponse.json({
        error: "Your pickup reservation expired before payment could be started. Contact WashMate support; do not submit another payment.",
      }, { status: 409 });
    }
    const allowedTips = [0, 10, 15, 20].map((percent) => percent === 0 ? 0 : Math.round(order.subtotal_cents * percent / 100));
    if (!Number.isInteger(tipCents) || !allowedTips.includes(tipCents)) {
      return NextResponse.json({ error: "Choose one of the available tip amounts." }, { status: 400 });
    }
    const totalCents = order.total_cents + tipCents;
    if (body?.authorizationAccepted !== true || !Number.isInteger(body?.authorizedAmountCents)
      || body.authorizedAmountCents !== totalCents) {
      return NextResponse.json({ error: "Review the exact total and explicitly authorize this payment before continuing." }, { status: 428 });
    }

    // A unique key per request avoids reusing an idempotency key whose prior
    // Checkout Session may have expired after a failed database reservation.
    const checkoutAttemptKey = randomUUID();
    if (payment.stripe_checkout_session_id) {
      try {
        const oldSession = await stripeRequest<{
          id: string;
          status?: string;
          payment_status?: string;
          url?: string;
          metadata?: Record<string, string>;
        }>(`/v1/checkout/sessions/${payment.stripe_checkout_session_id}`);
        if (oldSession.status === "complete") {
          return NextResponse.json({ error: "Stripe has already completed this checkout. Wait for WashMate to confirm the order; do not pay again." }, { status: 409 });
        }
        if (oldSession.status === "open" && Number(oldSession.metadata?.tip_cents ?? 0) === tipCents && oldSession.url) {
          return NextResponse.json({ url: oldSession.url, sessionId: oldSession.id, totalCents: order.total_cents + tipCents }, { headers: { "Cache-Control": "no-store" } });
        }
        if (oldSession.status === "open") {
          await stripeRequest(`/v1/checkout/sessions/${oldSession.id}/expire`, { method: "POST", form: new URLSearchParams() });
        }
      } catch (caught) {
        if (caught instanceof Error && caught.message.includes("already completed this checkout")) throw caught;
        // If the prior session is expired or unavailable, all concurrent retries
        // still share a new idempotency key derived from that prior session ID.
      }
    }

    const baseUrl = new URL(request.url).origin;
    if (order.tax_cents > 0) throw new Error("Stripe tax collection is not enabled for this staging checkout yet.");
    const transferGroup = `washmate_order_${order.id}`;
    const booking = (order.booking_details ?? {}) as Record<string, unknown>;
    const contact = (booking.contact ?? {}) as Record<string, unknown>;
    const customerEmail = typeof contact.email === "string" ? contact.email : "";
    const form = stripeForm({
      mode: "payment",
      success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}&order_id=${order.id}&checkout_token=${token}`,
      cancel_url: `${baseUrl}/checkout/stripe?token=${token}&cancelled=1`,
      client_reference_id: order.id,
      customer_email: customerEmail || undefined,
      "payment_method_types[0]": "card",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": order.subtotal_cents,
      "line_items[0][price_data][product_data][name]": "WashMate laundry service",
      "line_items[0][quantity]": 1,
      "metadata[order_id]": order.id,
      "metadata[customer_id]": order.customer_id,
      "metadata[provider_id]": order.provider_id,
      "metadata[tip_cents]": tipCents,
      "metadata[transfer_group]": transferGroup,
      "payment_intent_data[transfer_group]": transferGroup,
      "payment_intent_data[metadata][order_id]": order.id,
      "payment_intent_data[metadata][customer_id]": order.customer_id,
      "payment_intent_data[metadata][provider_id]": order.provider_id,
      "payment_intent_data[metadata][tip_cents]": tipCents,
      // Stripe requires the expiry to be at least 30 minutes in the future.
      // A 35-minute window leaves room for request transit and clock skew.
      "expires_at": Math.floor(Date.now() / 1000) + 35 * 60,
    });
    let itemIndex = 1;
    if (order.distance_fee_cents > 0) {
      form.set(`line_items[${itemIndex}][price_data][currency]`, "usd");
      form.set(`line_items[${itemIndex}][price_data][unit_amount]`, String(order.distance_fee_cents));
      form.set(`line_items[${itemIndex}][price_data][product_data][name]`, "Pickup and delivery distance");
      form.set(`line_items[${itemIndex}][quantity]`, "1");
      itemIndex++;
    }
    if (tipCents > 0) {
      form.set(`line_items[${itemIndex}][price_data][currency]`, "usd");
      form.set(`line_items[${itemIndex}][price_data][unit_amount]`, String(tipCents));
      form.set(`line_items[${itemIndex}][price_data][product_data][name]`, "Optional washer tip — 100% goes to your washer");
      form.set(`line_items[${itemIndex}][quantity]`, "1");
    }

    const session = await stripeRequest<{ id: string; url: string }>("/v1/checkout/sessions", {
      method: "POST",
      form,
      // Each request gets its own Stripe session key. The payment-row
      // compare-and-set below allows only one session to remain payable;
      // concurrent losers are explicitly expired.
      idempotencyKey: `washmate-checkout-${order.id}-${checkoutAttemptKey}`,
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL.");

    const authorizationTime = new Date().toISOString();
    const { error: authorizationEventError } = await db.from("order_events").insert({
      order_id: order.id,
      actor_id: link.customer_id,
      event_type: "customer_payment_authorized",
      message: `Customer explicitly authorized Stripe checkout for ${(totalCents / 100).toFixed(2)}. This records authorization to proceed; payment is not yet captured.`,
      metadata: {
        authorization_version: "washmate-checkout-authorization-v1",
        authorized_at: authorizationTime,
        authorized_amount_cents: totalCents,
        currency: "usd",
        tip_cents: tipCents,
        stripe_checkout_session_id: session.id,
        is_test: Boolean(order.is_test),
      },
      created_at: authorizationTime,
    });
    if (authorizationEventError) {
      await stripeRequest(`/v1/checkout/sessions/${session.id}/expire`, { method: "POST", form: new URLSearchParams(), idempotencyKey: `washmate-expire-unlogged-authorization-${session.id}` });
      throw authorizationEventError;
    }

    const expireCreatedSession = async () => {
      try {
        await stripeRequest(`/v1/checkout/sessions/${session.id}/expire`, {
          method: "POST",
          form: new URLSearchParams(),
          idempotencyKey: `washmate-expire-orphan-session-${session.id}`,
        });
      } catch {
        // A session can already be expired or completed; preserve the original database error.
      }
    };
    const restorePaymentReservation = async () => {
      await db.from("payments").update({
        stripe_checkout_session_id: payment.stripe_checkout_session_id ?? null,
        amount_cents: payment.amount_cents,
        stripe_processing_fee_estimated_cents: Math.round(Number(payment.amount_cents) * 0.029) + 30,
        tip_cents: payment.tip_cents ?? 0,
        updated_at: new Date().toISOString(),
      }).eq("id", payment.id).eq("status", "pending");
      await db.from("orders").update({
        tip_cents: order.tip_cents ?? 0,
        updated_at: new Date().toISOString(),
      }).eq("id", order.id).eq("status", "pending_payment");
    };

    let paymentUpdateQuery = db.from("payments").update({
      payment_provider: "stripe",
      stripe_checkout_session_id: session.id,
      stripe_transfer_group: transferGroup,
      amount_cents: totalCents,
      stripe_processing_fee_estimated_cents: Math.round(totalCents * 0.029) + 30,
      tip_cents: tipCents,
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id).eq("status", "pending");
    if (payment.stripe_checkout_session_id) {
      paymentUpdateQuery = paymentUpdateQuery.eq("stripe_checkout_session_id", payment.stripe_checkout_session_id);
    } else {
      paymentUpdateQuery = paymentUpdateQuery.is("stripe_checkout_session_id", null);
    }
    const { data: paymentUpdated, error: paymentUpdateError } = await paymentUpdateQuery.select("id").maybeSingle();
    if (paymentUpdateError || !paymentUpdated) {
      if (paymentUpdateError) {
        await expireCreatedSession();
        throw paymentUpdateError;
      }
      const { data: currentPayment, error: currentPaymentError } = await db.from("payments")
        .select("stripe_checkout_session_id").eq("id", payment.id).maybeSingle();
      if (!currentPaymentError && currentPayment?.stripe_checkout_session_id === session.id) {
        return NextResponse.json({ url: session.url, sessionId: session.id, totalCents }, { headers: { "Cache-Control": "no-store" } });
      }
      await expireCreatedSession();
      if (currentPaymentError) throw currentPaymentError;
      throw new Error("Another checkout choice is already being prepared. Refresh your order and try again.");
    }

    const { data: orderUpdated, error: orderUpdateError } = await db.from("orders").update({
      tip_cents: tipCents,
      updated_at: new Date().toISOString(),
    }).eq("id", order.id).eq("status", "pending_payment").select("id").maybeSingle();
    if (orderUpdateError || !orderUpdated) {
      await restorePaymentReservation();
      await expireCreatedSession();
      if (orderUpdateError) throw orderUpdateError;
      throw new Error("This order changed while checkout was being prepared. Refresh your order and try again.");
    }

    const { error: tokenExtendError } = await db.from("payment_checkout_sessions").update({
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }).eq("order_id", order.id);
    if (tokenExtendError) {
      await restorePaymentReservation();
      await expireCreatedSession();
      throw tokenExtendError;
    }
    return NextResponse.json({ url: session.url, sessionId: session.id, totalCents }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("WashMate Stripe checkout creation failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Secure checkout could not be started." }, { status: 400 });
  }
}
