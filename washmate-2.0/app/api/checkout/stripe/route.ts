import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AUTHORIZATION_VERSION = "washmate-saved-card-authorization-v1";
const CARD_CONSENT_VERSION = "washmate-card-on-file-on-session-v1";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function getCheckoutContext(token: string, allowCompleted = false) {
  if (!/^[0-9a-f]{64}$/i.test(token)) throw new Error("This checkout link is invalid.");
  const db = createAdminClient();
  const { data: link, error: linkError } = await db.from("payment_checkout_sessions")
    .select("order_id,customer_id,expires_at,used_at")
    .eq("token_hash", hashToken(token)).maybeSingle();
  if (linkError || !link || new Date(link.expires_at).getTime() <= Date.now()) throw new Error("This checkout link has expired.");
  if (link.used_at && !allowCompleted) throw new Error("This checkout link has already been used.");
  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    db.from("orders").select("id,order_number,customer_id,provider_id,status,subtotal_cents,distance_fee_cents,tax_cents,platform_fee_cents,total_cents,tip_cents,booking_details,is_test")
      .eq("id", link.order_id).eq("customer_id", link.customer_id).maybeSingle(),
    db.from("payments").select("id,status,provider_id,payment_provider,amount_cents,tip_cents,stripe_checkout_session_id,stripe_payment_intent_id,is_test")
      .eq("order_id", link.order_id).eq("customer_id", link.customer_id).maybeSingle(),
  ]);
  if (orderError || paymentError || !order || !payment) throw new Error("The order could not be found.");
  const alreadyPaid = payment.status === "succeeded" && ["pickup_scheduled", "washer_assigned", "washer_picked_up", "washing", "ready_for_delivery", "out_for_delivery", "delivered"].includes(order.status);
  if (payment.provider_id !== order.provider_id || payment.payment_provider !== "stripe"
    || (!alreadyPaid && (order.status !== "pending_payment" || order.provider_id !== null || payment.status !== "pending"))
    || (link.used_at && !alreadyPaid)) {
    throw new Error("This order is not ready for Stripe checkout.");
  }
  if (Boolean(order.is_test) !== Boolean(payment.is_test)) throw new Error("This order has a test-payment classification mismatch. Checkout is blocked.");
  return { db, link, order, payment };
}

async function getOrCreateStripeCustomer(db: ReturnType<typeof createAdminClient>, customerId: string, bookingDetails: unknown) {
  const { data: existing, error } = await db.from("stripe_customers")
    .select("stripe_customer_id").eq("customer_id", customerId).maybeSingle();
  if (error) throw error;
  if (existing?.stripe_customer_id) return existing.stripe_customer_id;

  const booking = (bookingDetails ?? {}) as Record<string, unknown>;
  const contact = (booking.contact ?? {}) as Record<string, unknown>;
  const email = typeof contact.email === "string" ? contact.email.trim() : "";
  const name = [contact.firstName, contact.lastName].filter((part) => typeof part === "string" && part.trim()).join(" ");
  const form = stripeForm({
    email: email || undefined,
    name: name || undefined,
    "metadata[washmate_customer_id]": customerId,
  });
  const stripeCustomer = await stripeRequest<{ id: string }>("/v1/customers", {
    method: "POST",
    form,
    idempotencyKey: `washmate-customer-${customerId}`,
  });
  if (!stripeCustomer.id) throw new Error("Stripe did not return a customer reference.");
  const { error: insertError } = await db.from("stripe_customers").insert({
    customer_id: customerId,
    stripe_customer_id: stripeCustomer.id,
  });
  if (insertError) {
    if (insertError.code !== "23505") throw insertError;
    const { data: concurrent, error: reloadError } = await db.from("stripe_customers")
      .select("stripe_customer_id").eq("customer_id", customerId).maybeSingle();
    if (reloadError || !concurrent?.stripe_customer_id) throw reloadError ?? new Error("The saved Stripe customer could not be loaded.");
    return concurrent.stripe_customer_id;
  }
  return stripeCustomer.id;
}

export async function GET(request: Request) {
  try {
    const token = new URL(request.url).searchParams.get("token") ?? "";
    const { db, link, order, payment } = await getCheckoutContext(token, true);
    const [{ data: customer, error: customerError }, { data: paymentMethod, error: methodError }] = await Promise.all([
      db.from("stripe_customers").select("stripe_customer_id").eq("customer_id", link.customer_id).maybeSingle(),
      db.from("stripe_payment_methods").select("stripe_payment_method_id,brand,last4,exp_month,exp_year")
        .eq("customer_id", link.customer_id).eq("is_default", true).maybeSingle(),
    ]);
    if (customerError || methodError) throw customerError ?? methodError;
    if (paymentMethod && !customer?.stripe_customer_id) throw new Error("Saved payment information needs support review before checkout can continue.");
    const subtotalCents = Math.max(0, order.subtotal_cents);
    const distanceFeeCents = Math.max(0, order.distance_fee_cents ?? 0);
    const taxCents = Math.max(0, order.tax_cents ?? 0);
    const platformFeeCents = Math.max(0, order.platform_fee_cents ?? 0);
    if (subtotalCents + distanceFeeCents + taxCents + platformFeeCents !== Number(order.total_cents)) {
      throw new Error("The order's itemized charges do not match its total. Checkout is paused until the amount is corrected.");
    }
    return NextResponse.json({
      orderId: order.id,
      orderNumber: order.order_number,
      subtotalCents,
      distanceFeeCents,
      taxCents,
      platformFeeCents,
      baseCents: Math.max(0, order.total_cents),
      tipOptions: [0, 10, 15, 20].map((percent) => ({
        percent,
        amountCents: percent === 0 ? 0 : Math.round(subtotalCents * percent / 100),
      })),
      paymentStatus: payment.status,
      orderStatus: order.status,
      paymentMethod: paymentMethod ? {
        id: paymentMethod.stripe_payment_method_id,
        brand: paymentMethod.brand,
        last4: paymentMethod.last4,
        expMonth: paymentMethod.exp_month,
        expYear: paymentMethod.exp_year,
      } : null,
      publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim().startsWith("pk_test_")
        ? process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY.trim() : "",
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
    const action = body?.action === "setup" ? "setup" : "pay";
    const { db, link, order, payment } = await getCheckoutContext(token);

    if (action === "setup") {
      if (body?.saveCardConsent !== true) {
        return NextResponse.json({ error: "Please confirm that you want to save this card to your WashMate account." }, { status: 428 });
      }
      const stripeCustomerId = await getOrCreateStripeCustomer(db, link.customer_id, order.booking_details);
      const consentedAt = new Date().toISOString();
      const { error: consentError } = await db.from("order_events").insert({
        order_id: order.id,
        actor_id: link.customer_id,
        event_type: "customer_payment_method_consent",
        message: "Customer consented to save a card to their WashMate account for future customer-confirmed, on-session payments.",
        metadata: {
          consent_version: CARD_CONSENT_VERSION,
          consented_at: consentedAt,
          stripe_customer_id: stripeCustomerId,
          usage: "on_session",
          is_test: Boolean(order.is_test),
        },
        created_at: consentedAt,
      });
      if (consentError) throw consentError;

      const configuredBaseUrl = process.env.RENDER_EXTERNAL_URL?.trim()
        || process.env.WASHMATE_PUBLIC_URL?.trim()
        || process.env.NEXT_PUBLIC_SITE_URL?.trim();
      let baseUrl: string;
      if (configuredBaseUrl) {
        const parsedBaseUrl = new URL(configuredBaseUrl);
        if (!["http:", "https:"].includes(parsedBaseUrl.protocol)) throw new Error("WashMate's public checkout URL is invalid.");
        baseUrl = parsedBaseUrl.origin;
      } else {
        const requestUrl = new URL(request.url);
        baseUrl = ["localhost", "127.0.0.1", "::1"].includes(requestUrl.hostname)
          ? "http://localhost:3000" : requestUrl.origin;
      }
      const setupForm = stripeForm({
        mode: "setup",
        customer: stripeCustomerId,
        "allowed_payment_method_types[0]": "card",
        "setup_intent_data[usage]": "on_session",
        success_url: `${baseUrl}/checkout/stripe?token=${encodeURIComponent(token)}&setup=success`,
        cancel_url: `${baseUrl}/checkout/stripe?token=${encodeURIComponent(token)}&setup=cancelled`,
        "metadata[order_id]": order.id,
        "metadata[customer_id]": link.customer_id,
        "metadata[is_test]": Boolean(order.is_test),
        "setup_intent_data[metadata][order_id]": order.id,
        "setup_intent_data[metadata][customer_id]": link.customer_id,
        "setup_intent_data[metadata][consent_version]": CARD_CONSENT_VERSION,
        "setup_intent_data[metadata][consented_at]": consentedAt,
        "setup_intent_data[metadata][is_test]": Boolean(order.is_test),
      });
      const session = await stripeRequest<{ id: string; url?: string }>("/v1/checkout/sessions", {
        method: "POST",
        form: setupForm,
        idempotencyKey: `washmate-card-setup-${order.id}-${randomUUID()}`,
      });
      if (!session.url) throw new Error("Stripe did not return a secure card setup page.");
      return NextResponse.json({ url: session.url }, { headers: { "Cache-Control": "no-store" } });
    }

    const tipCents = Number(body?.tipCents ?? 0);
    const totalCents = order.total_cents + tipCents;
    if (!Number.isInteger(tipCents) || ![0, 10, 15, 20].some((percent) =>
      (percent === 0 ? 0 : Math.round(order.subtotal_cents * percent / 100)) === tipCents)) {
      return NextResponse.json({ error: "Choose one of the available tip amounts." }, { status: 400 });
    }
    if (body?.authorizationAccepted !== true || !Number.isInteger(body?.authorizedAmountCents)
      || body.authorizedAmountCents !== totalCents) {
      return NextResponse.json({ error: "Review the exact total and explicitly authorize this payment before continuing." }, { status: 428 });
    }
    const authorizationId = typeof body?.authorizationId === "string" && /^[0-9a-f-]{36}$/i.test(body.authorizationId)
      ? body.authorizationId : "";
    if (!authorizationId) return NextResponse.json({ error: "Refresh checkout and confirm the amount again." }, { status: 400 });

    const [{ data: customer, error: customerError }, { data: savedMethod, error: methodError }] = await Promise.all([
      db.from("stripe_customers").select("stripe_customer_id").eq("customer_id", link.customer_id).maybeSingle(),
      db.from("stripe_payment_methods").select("stripe_payment_method_id,is_default")
        .eq("customer_id", link.customer_id).eq("is_default", true).maybeSingle(),
    ]);
    if (customerError || methodError) throw customerError ?? methodError;
    if (!customer?.stripe_customer_id || !savedMethod?.stripe_payment_method_id) {
      return NextResponse.json({ error: "Add a payment method to your WashMate account before confirming this order." }, { status: 409 });
    }

    const stripeMethod = await stripeRequest<{
      id: string; type?: string; customer?: string | { id?: string };
    }>(`/v1/payment_methods/${encodeURIComponent(savedMethod.stripe_payment_method_id)}`);
    const attachedCustomer = typeof stripeMethod.customer === "string" ? stripeMethod.customer : stripeMethod.customer?.id;
    if (stripeMethod.id !== savedMethod.stripe_payment_method_id || stripeMethod.type !== "card" || attachedCustomer !== customer.stripe_customer_id) {
      return NextResponse.json({ error: "The saved payment method could not be verified. Please update your card." }, { status: 409 });
    }

    const { data: existingAuthorization, error: authorizationLookupError } = await db.from("stripe_payment_authorizations")
      .select("authorization_id,order_id,customer_id,stripe_payment_method_id,amount_cents,tip_cents,stripe_payment_intent_id,status")
      .eq("authorization_id", authorizationId).maybeSingle();
    if (authorizationLookupError) throw authorizationLookupError;
    if (existingAuthorization) {
      if (existingAuthorization.order_id !== order.id || existingAuthorization.customer_id !== link.customer_id
        || existingAuthorization.stripe_payment_method_id !== savedMethod.stripe_payment_method_id
        || Number(existingAuthorization.amount_cents) !== totalCents || Number(existingAuthorization.tip_cents) !== tipCents) {
        return NextResponse.json({ error: "This payment authorization no longer matches the order total. Review and authorize again." }, { status: 409 });
      }
      if (existingAuthorization.stripe_payment_intent_id) {
        const priorIntent = await stripeRequest<{
          id: string; status: string; client_secret?: string | null; amount?: number;
        }>(`/v1/payment_intents/${existingAuthorization.stripe_payment_intent_id}`);
        return NextResponse.json({
          paymentIntentId: priorIntent.id,
          status: priorIntent.status,
          clientSecret: priorIntent.status === "requires_action" ? priorIntent.client_secret : null,
          totalCents,
        }, { headers: { "Cache-Control": "no-store" } });
      }
    } else {
      const holdNow = new Date().toISOString();
      const holdExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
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

      const authorizedAt = new Date().toISOString();
      const { error: authorizationInsertError } = await db.from("stripe_payment_authorizations").insert({
        authorization_id: authorizationId,
        order_id: order.id,
        payment_id: payment.id,
        customer_id: link.customer_id,
        stripe_payment_method_id: savedMethod.stripe_payment_method_id,
        amount_cents: totalCents,
        tip_cents: tipCents,
        currency: "usd",
        authorization_version: AUTHORIZATION_VERSION,
        authorized_at: authorizedAt,
        status: "created",
        is_test: Boolean(order.is_test),
      });
      if (authorizationInsertError) {
        if (authorizationInsertError.code !== "23505") throw authorizationInsertError;
        return NextResponse.json({ error: "This authorization is already being processed. Refresh checkout before trying again." }, { status: 409 });
      }
      const { error: eventError } = await db.from("order_events").insert({
        order_id: order.id,
        actor_id: link.customer_id,
        event_type: "customer_payment_authorized",
        message: `Customer explicitly authorized a saved-card payment of $${(totalCents / 100).toFixed(2)}.`,
        metadata: {
          authorization_id: authorizationId,
          authorization_version: AUTHORIZATION_VERSION,
          authorized_at: authorizedAt,
          authorized_amount_cents: totalCents,
          currency: "usd",
          tip_cents: tipCents,
          stripe_payment_method_id: savedMethod.stripe_payment_method_id,
          is_test: Boolean(order.is_test),
        },
        created_at: authorizedAt,
      });
      if (eventError) throw eventError;
    }

    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
    if (!publishableKey?.startsWith("pk_test_")) {
      return NextResponse.json({ error: "Stripe sandbox card verification is not configured yet. Please try again later." }, { status: 503 });
    }

    if (payment.stripe_payment_intent_id && !existingAuthorization) {
      const previousIntent = await stripeRequest<{
        id: string; status: string; amount?: number; metadata?: Record<string, string>;
      }>(`/v1/payment_intents/${payment.stripe_payment_intent_id}`);
      const previousAuthorizationId = previousIntent.metadata?.payment_authorization_id;
      if (!previousAuthorizationId) {
        return NextResponse.json({ error: "A prior Stripe checkout is still associated with this order. Contact WashMate support before retrying so you are not charged twice." }, { status: 409 });
      }
      if (["succeeded", "processing"].includes(previousIntent.status)) {
        return NextResponse.json({ error: "A payment for this order has already been submitted or completed. Please wait for WashMate to update your order; do not authorize another charge." }, { status: 409 });
      }
      if (["requires_action", "requires_confirmation", "requires_payment_method"].includes(previousIntent.status)) {
        await stripeRequest(`/v1/payment_intents/${previousIntent.id}/cancel`, {
          method: "POST",
          form: new URLSearchParams(),
          idempotencyKey: `washmate-cancel-prior-intent-${previousIntent.id}`,
        });
      }
      await db.from("stripe_payment_authorizations").update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("authorization_id", previousAuthorizationId);
    }

    const transferGroup = `washmate_order_${order.id}`;
    const baseUrl = new URL(request.url).origin;
    const intentForm = stripeForm({
      amount: totalCents,
      currency: "usd",
      customer: customer.stripe_customer_id,
      payment_method: savedMethod.stripe_payment_method_id,
      confirm: true,
      off_session: false,
      return_url: `${baseUrl}/checkout/stripe?token=${encodeURIComponent(token)}&payment=return`,
      "allowed_payment_method_types[0]": "card",
      transfer_group: transferGroup,
      "metadata[order_id]": order.id,
      "metadata[customer_id]": link.customer_id,
      "metadata[provider_id]": order.provider_id ?? "",
      "metadata[tip_cents]": tipCents,
      "metadata[payment_authorization_id]": authorizationId,
      "metadata[is_test]": Boolean(order.is_test),
    });
    const intent = await stripeRequest<{
      id: string; status: string; client_secret?: string | null; amount?: number;
    }>("/v1/payment_intents", {
      method: "POST",
      form: intentForm,
      idempotencyKey: `washmate-payment-auth-${authorizationId}`,
    });
    if (!intent.id || Number(intent.amount) !== totalCents) throw new Error("Stripe returned a payment that did not match the authorized total.");

    const now = new Date().toISOString();
    const { error: authorizationUpdateError } = await db.from("stripe_payment_authorizations").update({
      stripe_payment_intent_id: intent.id,
      status: intent.status === "requires_action" ? "requires_action"
        : intent.status === "processing" ? "processing"
        : intent.status === "succeeded" ? "succeeded" : "created",
      updated_at: now,
    }).eq("authorization_id", authorizationId);
    if (authorizationUpdateError) throw authorizationUpdateError;
    const { error: paymentUpdateError } = await db.from("payments").update({
      amount_cents: totalCents,
      tip_cents: tipCents,
      stripe_payment_intent_id: intent.id,
      stripe_transfer_group: transferGroup,
      stripe_processing_fee_estimated_cents: Math.round(totalCents * 0.029) + 30,
      updated_at: now,
    }).eq("id", payment.id).eq("status", "pending");
    if (paymentUpdateError) throw paymentUpdateError;
    const { error: orderUpdateError } = await db.from("orders").update({
      tip_cents: tipCents,
      updated_at: now,
    }).eq("id", order.id).eq("status", "pending_payment");
    if (orderUpdateError) throw orderUpdateError;

    if (intent.status === "requires_payment_method" || intent.status === "canceled") {
      await db.from("stripe_payment_authorizations").update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("authorization_id", authorizationId);
      return NextResponse.json({ error: "Stripe could not authorize this card. Please update your payment method and try again." }, { status: 402 });
    }
    if (intent.status === "requires_action" && !intent.client_secret) {
      throw new Error("Stripe requires additional card verification but did not return a secure confirmation token.");
    }
    return NextResponse.json({
      paymentIntentId: intent.id,
      status: intent.status,
      clientSecret: intent.status === "requires_action" ? intent.client_secret : null,
      totalCents,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("WashMate saved-card checkout failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Secure checkout could not be started." }, { status: 400 });
  }
}
