import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWashMateEmail } from "@/lib/resend";
import { stripeRequest, stripeForm } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StripeEvent = { id: string; type: string; livemode?: boolean; data?: { object?: Record<string, unknown> } };
type StripeCharge = { id: string; amount?: number; amount_refunded?: number; refunded?: boolean; balance_transaction?: string | { fee?: number } };
type StripePaymentIntent = { id: string; latest_charge?: string | { id?: string } | null };

function verifySignature(rawBody: string, signature: string, secret: string) {
  const parts = signature.split(",").map((part) => part.split("="));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  const timestampSeconds = Number(timestamp);
  if (!timestamp || !/^[0-9]+$/.test(timestamp) || !Number.isSafeInteger(timestampSeconds)
    || !signatures.length || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return signatures.some((candidate) => {
    try {
      const left = Buffer.from(expected, "hex");
      const right = Buffer.from(candidate, "hex");
      return left.length === right.length && timingSafeEqual(left, right);
    } catch {
      return false;
    }
  });
}

async function getPaymentForCharge(db: ReturnType<typeof createAdminClient>, chargeId: string, paymentIntentId?: string) {
  const { data, error } = await db.from("payments")
    .select("id,order_id,customer_id,provider_id,amount_cents,status,stripe_transfer_group,is_test")
    .eq("stripe_charge_id", chargeId).eq("payment_provider", "stripe").maybeSingle();
  if (error) throw error;
  if (data) return data;
  if (paymentIntentId) {
    const fallback = await db.from("payments")
      .select("id,order_id,customer_id,provider_id,amount_cents,status,stripe_transfer_group,is_test")
      .eq("stripe_payment_intent_id", paymentIntentId).eq("payment_provider", "stripe").maybeSingle();
    if (fallback.error) throw fallback.error;
    return fallback.data;
  }
  return null;
}

async function reverseEarningTransfer(db: ReturnType<typeof createAdminClient>, earning: Record<string, unknown>, amountCents: number, idempotencyKey: string) {
  const transferId = String(earning.stripe_transfer_id ?? "");
  if (!transferId || amountCents <= 0) return { reversed: 0, transferReversalId: null };
  const alreadyReversed = Number(earning.stripe_reversed_cents ?? 0);
  const remaining = Math.max(0, Number(earning.amount_cents ?? 0) - alreadyReversed);
  const amount = Math.min(remaining, amountCents);
  if (amount <= 0) return { reversed: 0, transferReversalId: null };
  const reversal = await stripeRequest<{ id: string }>(`/v1/transfers/${transferId}/reversals`, {
    method: "POST",
    form: stripeForm({ amount }),
    idempotencyKey,
  });
  const newReversed = alreadyReversed + amount;
  const full = newReversed >= Number(earning.amount_cents ?? 0);
  const { error } = await db.from("contractor_earnings").update({
    stripe_reversed_cents: newReversed,
    status: full ? "reversed" : "held",
    held_reason: full ? "Washer transfer reversed after customer refund or lost dispute." : "Partial transfer reversal; remaining balance requires reconciliation.",
    updated_at: new Date().toISOString(),
  }).eq("id", earning.id);
  if (error) throw error;
  const { error: eventError } = await db.from("contractor_earning_events").insert({
    earning_id: earning.id,
    event_type: "stripe_transfer_reversed",
    from_status: String(earning.status ?? ""),
    to_status: full ? "reversed" : "held",
    amount_cents: amount,
    reason: "Stripe refund/dispute recovery",
    provider_reference: reversal.id,
    idempotency_key: `stripe-reversal-event:${idempotencyKey}`,
    metadata: { transfer_id: transferId },
  });
  if (eventError && eventError.code !== "23505") throw eventError;
  return { reversed: amount, transferReversalId: reversal.id };
}


async function processSavedPaymentMethodSetup(db: ReturnType<typeof createAdminClient>, setupIntent: Record<string, unknown>) {
  const metadata = (setupIntent.metadata ?? {}) as Record<string, unknown>;
  const customerId = String(metadata.customer_id ?? "");
  const orderId = String(metadata.order_id ?? "");
  const paymentMethodId = typeof setupIntent.payment_method === "string"
    ? setupIntent.payment_method
    : String((setupIntent.payment_method as Record<string, unknown> | undefined)?.id ?? "");
  const stripeCustomerId = typeof setupIntent.customer === "string"
    ? setupIntent.customer
    : String((setupIntent.customer as Record<string, unknown> | undefined)?.id ?? "");
  if (!customerId || !orderId || !paymentMethodId || !stripeCustomerId
    || setupIntent.usage !== "on_session"
    || metadata.consent_version !== "washmate-card-on-file-on-session-v1"
    || typeof metadata.consented_at !== "string") {
    throw new Error("Stripe SetupIntent is missing the required WashMate customer, order, or on-session card consent.");
  }

  const { data: customer, error: customerError } = await db.from("stripe_customers")
    .select("stripe_customer_id").eq("customer_id", customerId).maybeSingle();
  if (customerError) throw customerError;
  if (!customer || customer.stripe_customer_id !== stripeCustomerId) throw new Error("Stripe SetupIntent customer does not match the WashMate customer mapping.");

  const method = await stripeRequest<{
    id: string; type?: string; customer?: string | { id?: string };
    card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number };
  }>(`/v1/payment_methods/${encodeURIComponent(paymentMethodId)}`);
  const attachedCustomer = typeof method.customer === "string" ? method.customer : method.customer?.id;
  if (method.id !== paymentMethodId || method.type !== "card" || attachedCustomer !== stripeCustomerId
    || !method.card?.brand || !method.card.last4 || !method.card.exp_month || !method.card.exp_year) {
    throw new Error("Stripe returned a payment method that could not be safely verified.");
  }

  if (orderId) {
    const { data: order, error: orderError } = await db.from("orders")
      .select("id,is_test").eq("id", orderId).eq("customer_id", customerId).maybeSingle();
    if (orderError) throw orderError;
    if (!order || Boolean(order.is_test) !== (String(metadata.is_test) === "true")) {
      throw new Error("Saved-card setup does not match the WashMate order's test classification.");
    }
  }

  const { error: unsetDefaultError } = await db.from("stripe_payment_methods")
    .update({ is_default: false, updated_at: new Date().toISOString() })
    .eq("customer_id", customerId).eq("is_default", true);
  if (unsetDefaultError) throw unsetDefaultError;

  const consentedAt = typeof metadata.consented_at === "string" ? metadata.consented_at : new Date().toISOString();
  const consentVersion = typeof metadata.consent_version === "string" ? metadata.consent_version : "washmate-card-on-file-on-session-v1";
  const { error: upsertError } = await db.from("stripe_payment_methods").upsert({
    stripe_payment_method_id: paymentMethodId,
    customer_id: customerId,
    brand: method.card.brand,
    last4: method.card.last4,
    exp_month: method.card.exp_month,
    exp_year: method.card.exp_year,
    is_default: true,
    consent_version: consentVersion,
    consented_at: consentedAt,
    updated_at: new Date().toISOString(),
  }, { onConflict: "stripe_payment_method_id" });
  if (upsertError) throw upsertError;

  if (orderId) {
    const setupIntentId = String(setupIntent.id ?? "");
    const { data: existingSavedEvent, error: savedEventLookupError } = await db.from("order_events")
      .select("id").eq("order_id", orderId).eq("event_type", "customer_payment_method_saved")
      .contains("metadata", { stripe_setup_intent_id: setupIntentId }).maybeSingle();
    if (savedEventLookupError) throw savedEventLookupError;
    if (!existingSavedEvent) {
      const { error: eventError } = await db.from("order_events").insert({
        order_id: orderId,
        actor_id: customerId,
        event_type: "customer_payment_method_saved",
        message: `Customer saved a ${method.card.brand} card ending in ${method.card.last4} to their WashMate account.`,
        metadata: {
          stripe_setup_intent_id: setupIntentId,
          stripe_payment_method_id: paymentMethodId,
          card_brand: method.card.brand,
          card_last4: method.card.last4,
          consent_version: consentVersion,
          consented_at: consentedAt,
          usage: "on_session",
          is_test: String(metadata.is_test) === "true",
        },
      });
      if (eventError) throw eventError;
    }
  }
}

async function processSavedCardPaymentIntentSucceeded(db: ReturnType<typeof createAdminClient>, intent: Record<string, unknown>, eventId: string) {
  const metadata = (intent.metadata ?? {}) as Record<string, unknown>;
  const authorizationId = String(metadata.payment_authorization_id ?? "");
  if (!authorizationId) return false;

  const { data: authorization, error: authorizationError } = await db.from("stripe_payment_authorizations")
    .select("authorization_id,order_id,payment_id,customer_id,stripe_payment_method_id,amount_cents,tip_cents,is_test,status")
    .eq("authorization_id", authorizationId).maybeSingle();
  if (authorizationError) throw authorizationError;
  if (!authorization) throw new Error("Saved-card payment authorization was not found.");
  const intentId = String(intent.id ?? "");
  const amount = Number(intent.amount_received ?? intent.amount ?? 0);
  const currency = String(intent.currency ?? "").toLowerCase();
  if (!intentId || amount !== Number(authorization.amount_cents) || currency !== "usd"
    || String(metadata.order_id ?? "") !== authorization.order_id
    || String(metadata.customer_id ?? "") !== authorization.customer_id
    || String(metadata.tip_cents ?? "0") !== String(authorization.tip_cents)) {
    throw new Error("Stripe PaymentIntent does not match the customer's exact-total authorization.");
  }

  const [{ data: payment, error: paymentError }, { data: order, error: orderError }, { data: stripeCustomer, error: stripeCustomerError }] = await Promise.all([
    db.from("payments").select("id,order_id,customer_id,provider_id,status,amount_cents,is_test")
      .eq("id", authorization.payment_id).maybeSingle(),
    db.from("orders").select("id,order_number,booking_details,customer_id,provider_id,status,is_test")
      .eq("id", authorization.order_id).maybeSingle(),
    db.from("stripe_customers").select("stripe_customer_id").eq("customer_id", authorization.customer_id).maybeSingle(),
  ]);
  if (paymentError || orderError || stripeCustomerError) throw paymentError ?? orderError ?? stripeCustomerError;
  if (!payment || !order || payment.order_id !== order.id || payment.customer_id !== order.customer_id
    || payment.customer_id !== authorization.customer_id || payment.provider_id !== order.provider_id
    || String(metadata.provider_id ?? "") !== String(payment.provider_id ?? "")
    || !stripeCustomer || String(intent.customer ?? "") !== stripeCustomer.stripe_customer_id
    || String(intent.payment_method ?? "") !== authorization.stripe_payment_method_id) {
    throw new Error("Stripe PaymentIntent customer, card, or order does not match WashMate's records.");
  }
  if (Boolean(payment.is_test) !== Boolean(order.is_test) || Boolean(order.is_test) !== Boolean(authorization.is_test)) {
    throw new Error("WashMate test-payment classification mismatch; payment fulfillment is blocked.");
  }

  const latestCharge = intent.latest_charge;
  const chargeId = typeof latestCharge === "string" ? latestCharge : String((latestCharge as Record<string, unknown> | null)?.id ?? "");
  if (!chargeId) throw new Error("Stripe PaymentIntent succeeded without a charge reference.");
  const charge = await stripeRequest<StripeCharge>(`/v1/charges/${chargeId}?expand%5B%5D=balance_transaction`);
  const processingFee = typeof charge.balance_transaction === "object" ? Number(charge.balance_transaction.fee ?? 0) : null;
  const now = new Date().toISOString();

  const { error: paymentUpdateError } = await db.from("payments").update({
    status: "succeeded",
    amount_cents: amount,
    tip_cents: Number(authorization.tip_cents),
    stripe_payment_intent_id: intentId,
    stripe_charge_id: chargeId,
    stripe_processing_fee_actual_cents: processingFee,
    updated_at: now,
  }).eq("id", payment.id).eq("status", "pending");
  if (paymentUpdateError) throw paymentUpdateError;
  const { error: authorizationUpdateError } = await db.from("stripe_payment_authorizations").update({
    status: "succeeded", stripe_payment_intent_id: intentId, updated_at: now,
  }).eq("authorization_id", authorizationId);
  if (authorizationUpdateError) throw authorizationUpdateError;

  if (["cancelled", "refunded"].includes(String(order.status))) {
    const { error: lateEventError } = await db.from("order_events").insert({
      order_id: order.id,
      event_type: "stripe_payment_after_cancel",
      message: "Stripe confirmed a saved-card payment after the WashMate order was cancelled or refunded; staff review is required.",
      metadata: { stripe_event_id: eventId, stripe_payment_intent_id: intentId, authorization_id: authorizationId },
    });
    if (lateEventError) throw lateEventError;
    return true;
  }

  if (order.status === "pending_payment") {
    const { data: updatedOrder, error: orderUpdateError } = await db.from("orders").update({
      status: "pickup_scheduled",
      total_cents: amount - Number(authorization.tip_cents),
      tip_cents: Number(authorization.tip_cents),
      updated_at: now,
    }).eq("id", order.id).eq("status", "pending_payment").select("id").maybeSingle();
    if (orderUpdateError) throw orderUpdateError;
    if (!updatedOrder) {
      const { data: currentOrder, error: currentOrderError } = await db.from("orders").select("status").eq("id", order.id).maybeSingle();
      if (currentOrderError) throw currentOrderError;
      if (currentOrder?.status !== "pickup_scheduled") throw new Error("Saved-card payment succeeded, but the order changed before fulfillment could be unlocked.");
    }
  } else if (order.status !== "pickup_scheduled") {
    throw new Error(`Saved-card payment succeeded while WashMate order was in unexpected status: ${order.status}. Manual review is required.`);
  }

  const { error: holdError } = await db.from("pickup_window_holds").update({
    status: "confirmed", confirmed_at: now, updated_at: now,
  }).eq("order_id", order.id).eq("status", "held");
  if (holdError) throw holdError;
  if (payment.provider_id && order.provider_id && !payment.is_test && !order.is_test) {
    const { error: earningError } = await db.rpc("wm_create_contractor_earning_for_paid_order", { p_order_id: order.id });
    if (earningError) throw earningError;
  }
  const { error: tokenError } = await db.from("payment_checkout_sessions").update({ used_at: now })
    .eq("order_id", order.id).is("used_at", null);
  if (tokenError) throw tokenError;

  const booking = (order.booking_details ?? {}) as Record<string, unknown>;
  const contact = (booking.contact ?? {}) as Record<string, unknown>;
  const email = typeof contact.email === "string" ? contact.email : "";
  if (email && !payment.is_test && !order.is_test) {
    const receipt = await sendWashMateEmail({
      to: email,
      subject: `WashMate payment received — order #${order.order_number}`,
      text: `Your Stripe payment of ${(amount / 100).toFixed(2)} was received for WashMate order #${order.order_number}. WashMate will now offer your paid order to approved washers. Your optional tip of ${(Number(authorization.tip_cents) / 100).toFixed(2)} is passed 100% to the washer.`,
      html: `<h2>Payment received</h2><p>Your payment of <strong>${(amount / 100).toFixed(2)}</strong> was received for WashMate order #${order.order_number}.</p><p>WashMate will now offer your paid order to approved washers. Your optional tip of ${(Number(authorization.tip_cents) / 100).toFixed(2)} is passed 100% to the washer.</p>`,
      idempotencyKey: `washmate-stripe-receipt-${order.id}`,
    });
    if (!receipt.ok) console.error("WashMate Stripe receipt email failed:", receipt.error);
  }
  const { error: eventError } = await db.from("order_events").insert({
    order_id: order.id,
    event_type: "stripe_payment_confirmed",
    message: payment.is_test || order.is_test
      ? "Stripe sandbox saved-card payment was confirmed for a test order; no revenue, washer earning, or payout was created."
      : "Stripe confirmed the customer's explicitly authorized saved-card payment; washer fulfillment is unlocked.",
    metadata: {
      stripe_event_id: eventId,
      stripe_payment_intent_id: intentId,
      authorization_id: authorizationId,
      authorized_amount_cents: amount,
    },
  });
  if (eventError) throw eventError;
  return true;
}

async function processPaymentIntentSucceeded(db: ReturnType<typeof createAdminClient>, intent: Record<string, unknown>) {
  const intentId = String(intent.id ?? "");
  const metadata = (intent.metadata ?? {}) as Record<string, unknown>;
  const orderId = String(metadata.order_id ?? "");
  if (!intentId || !orderId) return;
  const { data: payment, error } = await db.from("payments")
    .select("id").eq("order_id", orderId).eq("payment_provider", "stripe").maybeSingle();
  if (error) throw error;
  if (!payment) throw new Error("Stripe PaymentIntent does not match a WashMate payment.");
  const latestCharge = intent.latest_charge;
  const chargeId = typeof latestCharge === "string" ? latestCharge : String((latestCharge as Record<string, unknown> | null)?.id ?? "");
  if (!chargeId) throw new Error("Stripe PaymentIntent succeeded without a charge reference.");
  const charge = await stripeRequest<StripeCharge>(`/v1/charges/${chargeId}?expand%5B%5D=balance_transaction`);
  const processingFee = typeof charge.balance_transaction === "object" ? Number(charge.balance_transaction.fee ?? 0) : null;
  const { error: updateError } = await db.from("payments").update({
    stripe_payment_intent_id: intentId,
    stripe_charge_id: chargeId,
    stripe_processing_fee_actual_cents: processingFee,
    updated_at: new Date().toISOString(),
  }).eq("id", payment.id);
  if (updateError) throw updateError;
}

async function processPaidCheckout(db: ReturnType<typeof createAdminClient>, session: Record<string, unknown>, eventId: string) {
  const sessionId = String(session.id ?? "");
  const orderId = String((session.metadata as Record<string, unknown> | undefined)?.order_id ?? session.client_reference_id ?? "");
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : "";
  if (!sessionId || !orderId || !paymentIntentId || session.payment_status !== "paid") return;
  const { data: payment, error: paymentError } = await db.from("payments")
    .select("id,order_id,customer_id,provider_id,status,payment_provider,amount_cents,is_test")
    .eq("stripe_checkout_session_id", sessionId).maybeSingle();
  if (paymentError) throw paymentError;
  if (!payment || payment.order_id !== orderId || payment.payment_provider !== "stripe") throw new Error("Stripe Checkout Session does not match a WashMate payment record.");
  if (payment.status === "refunded" || payment.status === "partially_refunded") return;
  const { data: order, error: orderError } = await db.from("orders").select("id,order_number,booking_details,customer_id,provider_id,status,is_test")
    .eq("id", orderId).maybeSingle();
  if (orderError || !order) throw orderError ?? new Error("WashMate order was not found.");
  if (Boolean(payment.is_test) !== Boolean(order.is_test)) {
    throw new Error("WashMate test-data classification mismatch; payment fulfillment is blocked.");
  }

  const intent = await stripeRequest<StripePaymentIntent>(`/v1/payment_intents/${paymentIntentId}?expand%5B%5D=latest_charge`);
  const chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id ?? "";
  if (!chargeId) throw new Error("Stripe PaymentIntent has no successful charge.");
  const charge = await stripeRequest<StripeCharge>(`/v1/charges/${chargeId}?expand%5B%5D=balance_transaction`);
  const metadata = (session.metadata ?? {}) as Record<string, unknown>;
  const tipCents = Math.max(0, Number(metadata.tip_cents ?? 0));
  const paidAmount = Number(session.amount_total ?? 0);
  const processingFee = typeof charge.balance_transaction === "object" ? Number(charge.balance_transaction.fee ?? 0) : null;
  if (!Number.isInteger(paidAmount) || paidAmount !== Number(payment.amount_cents)) throw new Error("Stripe's paid amount does not match the WashMate checkout amount.");

  const now = new Date().toISOString();
  const { error: updatePaymentError } = await db.from("payments").update({
    status: "succeeded",
    amount_cents: paidAmount,
    stripe_payment_intent_id: paymentIntentId,
    stripe_charge_id: chargeId,
    stripe_processing_fee_actual_cents: processingFee,
    tip_cents: tipCents,
    updated_at: now,
  }).eq("id", payment.id);
  if (updatePaymentError) throw updatePaymentError;

  const taxCents = Number((session.total_details as Record<string, unknown> | undefined)?.amount_tax ?? 0);
  if (["cancelled", "refunded"].includes(String(order.status))) {
    const { error: latePaymentEventError } = await db.from("order_events").insert({
      order_id: orderId,
      event_type: "stripe_payment_after_cancel",
      message: "Stripe confirmed payment after the WashMate order was cancelled or refunded; staff review is required.",
      metadata: { stripe_event_id: eventId, stripe_checkout_session_id: sessionId },
    });
    if (latePaymentEventError) throw latePaymentEventError;
    return;
  }
  if (order.status === "pending_payment") {
    const { data: orderUpdated, error: orderUpdateError } = await db.from("orders").update({
      status: "pickup_scheduled",
      total_cents: paidAmount - tipCents,
      tax_cents: taxCents,
      tip_cents: tipCents,
      updated_at: now,
    }).eq("id", orderId).eq("status", "pending_payment").select("id").maybeSingle();
    if (orderUpdateError) throw orderUpdateError;
    if (!orderUpdated) {
      const { data: currentOrder, error: currentOrderError } = await db.from("orders")
        .select("status").eq("id", orderId).maybeSingle();
      if (currentOrderError) throw currentOrderError;
      if (currentOrder?.status !== "pickup_scheduled") {
        throw new Error("Stripe payment succeeded, but the order status changed before fulfillment could be unlocked. Manual review is required.");
      }
    }
  } else if (order.status !== "pickup_scheduled") {
    throw new Error(`Stripe payment succeeded while WashMate order was in unexpected status: ${order.status}. Manual review is required.`);
  }
  const { error: holdError } = await db.from("pickup_window_holds").update({
    status: "confirmed", confirmed_at: now, updated_at: now,
  }).eq("order_id", orderId).eq("status", "held");
  if (holdError) throw holdError;
  if (payment.provider_id && order.provider_id && !payment.is_test && !order.is_test) {
    const { error: earningError } = await db.rpc("wm_create_contractor_earning_for_paid_order", { p_order_id: orderId });
    if (earningError) throw earningError;
  }
  const { error: tokenUseError } = await db.from("payment_checkout_sessions")
    .update({ used_at: now }).eq("order_id", orderId).is("used_at", null);
  if (tokenUseError) throw tokenUseError;

  const booking = (order.booking_details ?? {}) as Record<string, unknown>;
  const contact = (booking.contact ?? {}) as Record<string, unknown>;
  const email = typeof contact.email === "string" ? contact.email : "";
  if (email && !payment.is_test && !order.is_test) {
    const receipt = await sendWashMateEmail({
      to: email,
      subject: `WashMate payment received — order #${order.order_number}`,
      text: `Your Stripe payment of ${(paidAmount / 100).toFixed(2)} was received for WashMate order #${order.order_number}. WashMate will now offer your paid order to approved washers. Your optional tip of ${(tipCents / 100).toFixed(2)} is passed 100% to the washer.`,
      html: `<h2>Payment received</h2><p>Your payment of <strong>$${(paidAmount / 100).toFixed(2)}</strong> was received for WashMate order #${order.order_number}.</p><p>WashMate will now offer your paid order to approved washers. Your optional tip of ${(tipCents / 100).toFixed(2)} is passed 100% to the washer.</p>`,
      idempotencyKey: `washmate-stripe-receipt-${orderId}`,
    });
    if (!receipt.ok) console.error("WashMate Stripe receipt email failed:", receipt.error);
  }
  const { error: confirmedEventError } = await db.from("order_events").insert({
    order_id: orderId,
    event_type: "stripe_payment_confirmed",
    message: payment.is_test || order.is_test
      ? "Stripe sandbox payment was confirmed for a test order; no revenue, washer earning, or payout was created."
      : "Stripe confirmed customer payment; the paid order is available for washer dispatch.",
    metadata: { stripe_event_id: eventId, stripe_checkout_session_id: sessionId, stripe_payment_intent_id: paymentIntentId },
  });
  if (confirmedEventError) throw confirmedEventError;
}

async function processRefundUpdated(db: ReturnType<typeof createAdminClient>, refund: Record<string, unknown>) {
  const refundId = String(refund.id ?? "");
  if (!refundId) return;
  const metadata = (refund.metadata ?? {}) as Record<string, unknown>;
  const requestId = String(metadata.washmate_refund_request_id ?? "");
  const stripeStatus = String(refund.status ?? "");
  const requestStatus = stripeStatus === "succeeded"
    ? "succeeded"
    : ["failed", "canceled"].includes(stripeStatus) ? "failed" : "processing";

  let update = db.from("refund_requests").update({
    stripe_refund_id: refundId,
    status: requestStatus,
    updated_at: new Date().toISOString(),
  });
  if (requestId) {
    update = update.eq("id", requestId).in("status", ["approved", "processing", "failed", "succeeded"]);
  } else {
    update = update.eq("stripe_refund_id", refundId).in("status", ["approved", "processing", "failed", "succeeded"]);
  }
  const { error } = await update;
  if (error) throw error;
}

async function processChargeRefund(db: ReturnType<typeof createAdminClient>, charge: StripeCharge, eventId: string) {
  const paymentIntentId = typeof (charge as Record<string, unknown>).payment_intent === "string" ? String((charge as Record<string, unknown>).payment_intent) : undefined;
  const payment = await getPaymentForCharge(db, charge.id, paymentIntentId);
  if (!payment) throw new Error("Stripe refund event arrived before its WashMate payment reference was recorded; retry required.");
  const chargeAmount = Math.max(1, Number(charge.amount ?? payment.amount_cents));
  const refunded = Math.max(0, Number(charge.amount_refunded ?? 0));
  const fullRefund = charge.refunded === true || refunded >= chargeAmount;

  const refundCollection = (charge as Record<string, unknown>).refunds as { data?: Array<{ id?: string; status?: string }> } | undefined;
  for (const refund of refundCollection?.data ?? []) {
    if (!refund.id) continue;
    const refundStatus = refund.status === "succeeded" ? "succeeded"
      : ["failed", "canceled"].includes(String(refund.status)) ? "failed" : "processing";
    const { error: refundRequestUpdateError } = await db.from("refund_requests").update({
      status: refundStatus,
      updated_at: new Date().toISOString(),
    }).eq("stripe_refund_id", refund.id);
    if (refundRequestUpdateError) throw refundRequestUpdateError;
  }
  const { error: paymentError } = await db.from("payments").update({
    status: fullRefund ? "refunded" : "partially_refunded",
    updated_at: new Date().toISOString(),
  }).eq("id", payment.id);
  if (paymentError) throw paymentError;
  if (fullRefund) {
    const { error: orderError } = await db.from("orders").update({
      status: "refunded", updated_at: new Date().toISOString(),
    }).eq("id", payment.order_id);
    if (orderError) throw orderError;
  }

  const { data: earning, error: earningError } = await db.from("contractor_earnings")
    .select("id,amount_cents,status,held_reason,stripe_transfer_id,stripe_reversed_cents")
    .eq("order_id", payment.order_id).eq("contractor_id", payment.provider_id).is("adjustment_of", null).maybeSingle();
  if (earningError) throw earningError;
  if (!earning) return;
  if (fullRefund && earning.stripe_transfer_id) {
    await reverseEarningTransfer(db, earning as Record<string, unknown>, Number(earning.amount_cents), `washmate-refund-reversal-${eventId}`);
  } else {
    const { error: holdError } = await db.from("contractor_earnings").update({
      status: "held",
      held_reason: fullRefund
        ? "Customer payment was fully refunded; washer transfer blocked pending reconciliation."
        : "Customer payment was partially refunded; manual allocation and payout reconciliation are required.",
      updated_at: new Date().toISOString(),
    }).eq("id", earning.id);
    if (holdError) throw holdError;
  }
}

async function processTransferReversed(db: ReturnType<typeof createAdminClient>, transfer: Record<string, unknown>, eventId: string) {
  const transferId = String(transfer.id ?? "");
  if (!transferId) return;
  const { data: earning, error } = await db.from("contractor_earnings")
    .select("id,amount_cents,status,stripe_reversed_cents")
    .eq("stripe_transfer_id", transferId).maybeSingle();
  if (error) throw error;
  if (!earning) return;
  const reversed = Math.max(Number(earning.stripe_reversed_cents ?? 0), Number(transfer.amount_reversed ?? 0));
  const full = reversed >= Number(earning.amount_cents ?? 0);
  const { error: earningUpdateError } = await db.from("contractor_earnings").update({
    stripe_reversed_cents: reversed,
    status: full ? "reversed" : "held",
    held_reason: full ? "Stripe reports the washer transfer has been fully reversed." : "Stripe reports a partial washer transfer reversal; reconciliation is required.",
    updated_at: new Date().toISOString(),
  }).eq("id", earning.id);
  if (earningUpdateError) throw earningUpdateError;
  const { error: eventInsertError } = await db.from("contractor_earning_events").insert({
    earning_id: earning.id,
    event_type: "stripe_transfer_reversed",
    from_status: earning.status,
    to_status: full ? "reversed" : "held",
    amount_cents: reversed,
    reason: "Stripe transfer reversal webhook reconciliation.",
    provider_reference: transferId,
    idempotency_key: `stripe-transfer-reversed-event:${eventId}`,
    metadata: { stripe_transfer_id: transferId, amount_reversed: reversed },
  });
  if (eventInsertError && eventInsertError.code !== "23505") throw eventInsertError;
}

async function processTransferReversalFailed(db: ReturnType<typeof createAdminClient>, reversal: Record<string, unknown>, eventId: string) {
  const transferId = typeof reversal.transfer === "string"
    ? reversal.transfer
    : String((reversal.transfer as Record<string, unknown> | undefined)?.id ?? "");
  if (!transferId) return;
  const { data: earning, error } = await db.from("contractor_earnings")
    .select("id,status,amount_cents,stripe_reversed_cents")
    .eq("stripe_transfer_id", transferId).maybeSingle();
  if (error) throw error;
  if (!earning) return;
  const { error: holdError } = await db.from("contractor_earnings").update({
    status: "held",
    held_reason: "Stripe could not complete a transfer reversal. Manual payout and refund reconciliation is required.",
    failure_reason: String(reversal.failure_reason ?? "Stripe transfer reversal failed.").slice(0, 500),
    updated_at: new Date().toISOString(),
  }).eq("id", earning.id);
  if (holdError) throw holdError;
  const { error: eventError } = await db.from("contractor_earning_events").insert({
    earning_id: earning.id,
    event_type: "stripe_transfer_reversal_failed",
    from_status: earning.status,
    to_status: "held",
    amount_cents: Number(reversal.amount ?? 0),
    reason: "Stripe reported that a transfer reversal failed; manual reconciliation is required.",
    provider_reference: String(reversal.id ?? transferId),
    idempotency_key: `stripe-transfer-reversal-failed:${eventId}`,
    metadata: { stripe_transfer_id: transferId, failure_reason: reversal.failure_reason ?? null },
  });
  if (eventError && eventError.code !== "23505") throw eventError;
}

async function processDispute(db: ReturnType<typeof createAdminClient>, dispute: Record<string, unknown>, eventType: string, eventId: string) {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : String((dispute.charge as Record<string, unknown> | undefined)?.id ?? "");
  if (!chargeId) return;
  const paymentIntentId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : undefined;
  const payment = await getPaymentForCharge(db, chargeId, paymentIntentId);
  if (!payment) throw new Error("Stripe dispute event arrived before its WashMate payment reference was recorded; retry required.");
  if (payment.is_test) return;
  const { data: earning, error } = await db.from("contractor_earnings")
    .select("id,amount_cents,status,held_reason,stripe_transfer_id,stripe_reversed_cents")
    .eq("order_id", payment.order_id).eq("contractor_id", payment.provider_id).is("adjustment_of", null).maybeSingle();
  if (error) throw error;
  if (!earning) return;
  if (eventType === "charge.dispute.created") {
    const { error: holdError } = await db.from("contractor_earnings").update({
      status: "held",
      held_reason: "Stripe dispute opened; washer transfer is held pending the dispute outcome.",
      updated_at: new Date().toISOString(),
    }).eq("id", earning.id);
    if (holdError) throw holdError;
    return;
  }
  const outcome = String(dispute.status ?? "");
  if (outcome === "lost") {
    await reverseEarningTransfer(db, earning as Record<string, unknown>, Number(earning.amount_cents), `washmate-dispute-reversal-${eventId}`);
  } else if (outcome === "won") {
    if (payment.status === "refunded" || payment.status === "partially_refunded") {
      const { error: holdError } = await db.from("contractor_earnings").update({
        status: "held",
        held_reason: "Dispute was won, but a separate refund remains on the payment; manual reconciliation is required.",
        updated_at: new Date().toISOString(),
      }).eq("id", earning.id);
      if (holdError) throw holdError;
      return;
    }
    const { data: order, error: orderError } = await db.from("orders").select("status").eq("id", payment.order_id).maybeSingle();
    if (orderError) throw orderError;
    const { error: earningUpdateError } = await db.from("contractor_earnings").update({
      status: earning.stripe_transfer_id ? "paid" : order?.status === "delivered" ? "approved" : "pending",
      held_reason: null,
      updated_at: new Date().toISOString(),
    }).eq("id", earning.id);
    if (earningUpdateError) throw earningUpdateError;
  }
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature") ?? "";
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret || !verifySignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid Stripe webhook signature." }, { status: 400 });
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    return NextResponse.json({ error: "Invalid Stripe event payload." }, { status: 400 });
  }
  if (!event.id || !event.type) return NextResponse.json({ error: "Stripe event is missing an ID or type." }, { status: 400 });

  if (process.env.STRIPE_ENVIRONMENT !== "sandbox" || event.livemode !== false) {
    return NextResponse.json({ error: "WashMate staging only accepts Stripe sandbox events." }, { status: 400 });
  }

  const db = createAdminClient();
  const { error: insertError } = await db.from("payment_webhook_events").insert({
    provider: "stripe",
    stripe_event_id: event.id,
    event_type: event.type,
    processing_status: "processing",
    processing_started_at: new Date().toISOString(),
    attempts: 1,
  });
  if (insertError) {
    if (insertError.code !== "23505") return NextResponse.json({ error: "Webhook event could not be recorded." }, { status: 500 });
    const { data: existing, error: existingError } = await db.from("payment_webhook_events")
      .select("processing_status,processing_started_at,attempts").eq("stripe_event_id", event.id).maybeSingle();
    if (existingError || !existing) return NextResponse.json({ error: "Webhook retry state could not be loaded." }, { status: 500 });
    if (existing.processing_status === "processed") return NextResponse.json({ received: true, duplicate: true });
    const startedAt = existing.processing_started_at ? new Date(existing.processing_started_at).getTime() : 0;
    const processingIsRecent = existing.processing_status === "processing" && Date.now() - startedAt < 5 * 60 * 1000;
    if (processingIsRecent) return NextResponse.json({ received: true, duplicate: true });

    // Compare-and-set the stale/failed event lease so only one concurrent retry
    // can take ownership of this Stripe event.
    let retryLeaseQuery = db.from("payment_webhook_events").update({
      processing_status: "processing",
      processing_started_at: new Date().toISOString(),
      attempts: Number(existing.attempts ?? 0) + 1,
      error_message: null,
    }).eq("stripe_event_id", event.id).eq("processing_status", existing.processing_status);
    if (existing.processing_started_at) {
      retryLeaseQuery = retryLeaseQuery.eq("processing_started_at", existing.processing_started_at);
    } else {
      retryLeaseQuery = retryLeaseQuery.is("processing_started_at", null);
    }
    const { data: retryLease, error: retryLeaseError } = await retryLeaseQuery
      .select("stripe_event_id").maybeSingle();
    if (retryLeaseError) return NextResponse.json({ error: "Webhook retry lease could not be acquired." }, { status: 500 });
    if (!retryLease) return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    const object = event.data?.object ?? {};
    if (event.type === "setup_intent.succeeded") {
      await processSavedPaymentMethodSetup(db, object);
    } else if (event.type === "payment_intent.succeeded") {
      const savedCardHandled = await processSavedCardPaymentIntentSucceeded(db, object, event.id);
      if (!savedCardHandled) await processPaymentIntentSucceeded(db, object);
    } else if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") {
      const metadata = (object.metadata ?? {}) as Record<string, unknown>;
      const authorizationId = String(metadata.payment_authorization_id ?? "");
      if (authorizationId) {
        const { error: authorizationError } = await db.from("stripe_payment_authorizations")
          .update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("authorization_id", authorizationId).neq("status", "succeeded");
        if (authorizationError) throw authorizationError;
      }
    } else if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      if (event.type === "checkout.session.completed" && object.mode === "setup") {
        const setupIntentRef = object.setup_intent;
        const setupIntentId = typeof setupIntentRef === "string"
          ? setupIntentRef : String((setupIntentRef as Record<string, unknown> | null)?.id ?? "");
        if (!setupIntentId) throw new Error("Stripe completed saved-card Checkout without a SetupIntent reference.");
        const setupIntent = await stripeRequest<Record<string, unknown>>(
          `/v1/setup_intents/${encodeURIComponent(setupIntentId)}`,
        );
        await processSavedPaymentMethodSetup(db, setupIntent);
      } else {
        await processPaidCheckout(db, object, event.id);
      }
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      const sessionId = String(object.id ?? "");
      // A customer may change the tip or retry checkout, causing an older
      // Checkout Session to be expired. Only clear the reservation if this
      // event still refers to the session currently attached to the payment.
      // Keep the order and payment pending so a fresh Stripe session can be
      // created while the pickup hold remains valid.
      const { data: payment, error: paymentLookupError } = await db.from("payments")
        .select("id,stripe_checkout_session_id,status")
        .eq("stripe_checkout_session_id", sessionId)
        .eq("payment_provider", "stripe")
        .maybeSingle();
      if (paymentLookupError) throw paymentLookupError;
      if (payment && payment.status === "pending" && payment.stripe_checkout_session_id === sessionId) {
        const { error: paymentUpdateError } = await db.from("payments").update({
          stripe_checkout_session_id: null,
          updated_at: new Date().toISOString(),
        }).eq("id", payment.id).eq("status", "pending").eq("stripe_checkout_session_id", sessionId);
        if (paymentUpdateError) throw paymentUpdateError;
      }
    } else if (event.type === "charge.refunded") {
      await processChargeRefund(db, object as StripeCharge, event.id);
    } else if (event.type === "refund.updated") {
      await processRefundUpdated(db, object);
    } else if (event.type === "transfer.reversed") {
      await processTransferReversed(db, object, event.id);
    } else if (event.type === "transfer.reversal.failed") {
      await processTransferReversalFailed(db, object, event.id);
    } else if (event.type === "charge.dispute.created" || event.type === "charge.dispute.closed") {
      await processDispute(db, object, event.type, event.id);
    }

    const { error: processedError } = await db.from("payment_webhook_events").update({
      processing_status: "processed", processed_at: new Date().toISOString(),
      processing_started_at: null, error_message: null,
    }).eq("stripe_event_id", event.id);
    if (processedError) throw processedError;
    return NextResponse.json({ received: true });
  } catch (caught) {
    console.error("WashMate Stripe webhook processing failed:", caught);
    await db.from("payment_webhook_events").update({
      processing_status: "failed",
      processing_started_at: null,
      error_message: caught instanceof Error ? caught.message.slice(0, 500) : "Unknown Stripe webhook processing error",
    }).eq("stripe_event_id", event.id);
    return NextResponse.json({ error: "Stripe webhook processing failed; Stripe may retry." }, { status: 500 });
  }
}
