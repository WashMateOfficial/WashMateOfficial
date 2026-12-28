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
  if (!timestamp || !/^\\d+$/.test(timestamp) || !Number.isSafeInteger(timestampSeconds)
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
    .select("id,order_id,customer_id,provider_id,amount_cents,status,stripe_transfer_group")
    .eq("stripe_charge_id", chargeId).eq("payment_provider", "stripe").maybeSingle();
  if (error) throw error;
  if (data) return data;
  if (paymentIntentId) {
    const fallback = await db.from("payments")
      .select("id,order_id,customer_id,provider_id,amount_cents,status,stripe_transfer_group")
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
    .select("id,order_id,customer_id,provider_id,status,payment_provider,amount_cents")
    .eq("stripe_checkout_session_id", sessionId).maybeSingle();
  if (paymentError) throw paymentError;
  if (!payment || payment.order_id !== orderId || payment.payment_provider !== "stripe") throw new Error("Stripe Checkout Session does not match a WashMate payment record.");
  if (payment.status === "refunded" || payment.status === "partially_refunded") return;
  const { data: order, error: orderError } = await db.from("orders").select("id,order_number,booking_details,customer_id,status")
    .eq("id", orderId).maybeSingle();
  if (orderError || !order) throw orderError ?? new Error("WashMate order was not found.");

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
      total_cents: paidAmount,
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
  const { error: earningError } = await db.rpc("wm_create_contractor_earning_for_paid_order", { p_order_id: orderId });
  if (earningError) throw earningError;
  const { error: tokenUseError } = await db.from("payment_checkout_sessions")
    .update({ used_at: now }).eq("order_id", orderId).is("used_at", null);
  if (tokenUseError) throw tokenUseError;

  const booking = (order.booking_details ?? {}) as Record<string, unknown>;
  const contact = (booking.contact ?? {}) as Record<string, unknown>;
  const email = typeof contact.email === "string" ? contact.email : "";
  if (email) {
    const receipt = await sendWashMateEmail({
      to: email,
      subject: `WashMate payment received — order #${order.order_number}`,
      text: `Your Stripe payment of $${(paidAmount / 100).toFixed(2)} was received for WashMate order #${order.order_number}. Your washer can now begin fulfillment. Your optional tip of $${(tipCents / 100).toFixed(2)} is passed 100% to the washer.`,
      html: `<h2>Payment received</h2><p>Your payment of <strong>$${(paidAmount / 100).toFixed(2)}</strong> was received for WashMate order #${order.order_number}.</p><p>Your washer can now begin fulfillment. Your optional tip of $${(tipCents / 100).toFixed(2)} is passed 100% to the washer.</p>`,
      idempotencyKey: `washmate-stripe-receipt-${orderId}`,
    });
    if (!receipt.ok) console.error("WashMate Stripe receipt email failed:", receipt.error);
  }
  const { error: confirmedEventError } = await db.from("order_events").insert({
    order_id: orderId,
    event_type: "stripe_payment_confirmed",
    message: "Stripe confirmed customer payment; washer fulfillment is unlocked.",
    metadata: { stripe_event_id: eventId, stripe_checkout_session_id: sessionId, stripe_payment_intent_id: paymentIntentId },
  });
  if (confirmedEventError) throw confirmedEventError;
}

async function processRefundUpdated(db: ReturnType<typeof createAdminClient>, refund: Record<string, unknown>, eventId: string) {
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

  // Re-read the charge on every refund lifecycle event. Pending amounts are
  // reserved and hold washer earnings, but only succeeded refunds count toward
  // the customer's final refunded total or trigger a transfer reversal.
  const chargeValue = refund.charge;
  const chargeId = typeof chargeValue === "string"
    ? chargeValue
    : String((chargeValue as Record<string, unknown> | null)?.id ?? "");
  if (chargeId) {
    const charge = await stripeRequest<StripeCharge>(`/v1/charges/${encodeURIComponent(chargeId)}`);
    await processChargeRefund(db, charge, eventId);
  }
}

async function processChargeRefund(db: ReturnType<typeof createAdminClient>, charge: StripeCharge, eventId: string) {
  const paymentIntentId = typeof (charge as Record<string, unknown>).payment_intent === "string"
    ? String((charge as Record<string, unknown>).payment_intent) : undefined;
  const payment = await getPaymentForCharge(db, charge.id, paymentIntentId);
  if (!payment) throw new Error("Stripe refund event arrived before its WashMate payment reference was recorded; retry required.");

  // Do not treat pending refunds as completed. Stripe can hold a refund while
  // the platform balance is insufficient, and it can later fail asynchronously.
  const refundList = await stripeRequest<{ data: Array<{
    id: string;
    amount: number;
    status?: string;
    metadata?: Record<string, unknown>;
  }> }>(`/v1/charges/${encodeURIComponent(charge.id)}/refunds?limit=100`);
  if (!Array.isArray(refundList.data) || refundList.data.length === 0) {
    throw new Error("Stripe refund records were not available yet; retry reconciliation.");
  }

  let succeededRefundedCents = 0;
  let hasPendingRefund = false;
  for (const refund of refundList.data) {
    if (refund.status === "succeeded") succeededRefundedCents += Number(refund.amount ?? 0);
    if (refund.status === "pending") hasPendingRefund = true;
    if (!refund.id) continue;

    const requestId = String(refund.metadata?.washmate_refund_request_id ?? "");
    const refundStatus = refund.status === "succeeded" ? "succeeded"
      : ["failed", "canceled"].includes(String(refund.status)) ? "failed" : "processing";
    let requestUpdate = db.from("refund_requests").update({
      stripe_refund_id: refund.id,
      status: refundStatus,
      updated_at: new Date().toISOString(),
    });
    requestUpdate = requestId
      ? requestUpdate.eq("id", requestId).in("status", ["approved", "processing", "failed", "succeeded"])
      : requestUpdate.eq("stripe_refund_id", refund.id).in("status", ["approved", "processing", "failed", "succeeded"]);
    const { error: refundRequestUpdateError } = await requestUpdate;
    if (refundRequestUpdateError) throw refundRequestUpdateError;
  }

  const chargeAmount = Math.max(1, Number(charge.amount ?? payment.amount_cents));
  const fullRefund = succeededRefundedCents >= chargeAmount;
  const nextPaymentStatus = fullRefund ? "refunded"
    : succeededRefundedCents > 0 ? "partially_refunded" : "succeeded";
  const { error: paymentError } = await db.from("payments").update({
    status: nextPaymentStatus,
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

  if (earning.status === "reversed") return;

  if (fullRefund && earning.stripe_transfer_id) {
    const { error: reversalHoldError } = await db.from("contractor_earnings").update({
      status: "held",
      held_reason: "Full customer refund succeeded; washer transfer reversal is in progress.",
      updated_at: new Date().toISOString(),
    }).eq("id", earning.id);
    if (reversalHoldError) throw reversalHoldError;
    await reverseEarningTransfer(
      db,
      { ...earning, status: "held" } as Record<string, unknown>,
      Number(earning.amount_cents),
      `washmate-refund-reversal-${earning.id}-${succeededRefundedCents}`,
    );
  } else {
    const holdReason = succeededRefundedCents > 0
      ? "Customer payment was partially refunded; manual allocation and payout reconciliation are required."
      : hasPendingRefund
        ? "A Stripe refund is pending; washer payout is held until the refund reaches a final status."
        : "A Stripe refund failed or was canceled; administrator review is required before releasing washer earnings.";
    const { error: holdError } = await db.from("contractor_earnings").update({
      status: "held",
      held_reason: holdReason,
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
    if (event.type === "payment_intent.succeeded") {
      await processPaymentIntentSucceeded(db, object);
    } else if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      await processPaidCheckout(db, object, event.id);
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      const sessionId = String(object.id ?? "");
      const { data: payment } = await db.from("payments").select("id,order_id").eq("stripe_checkout_session_id", sessionId).maybeSingle();
      if (payment) {
        const { error: paymentUpdateError } = await db.from("payments").update({
          status: "failed", updated_at: new Date().toISOString(),
        }).eq("id", payment.id).eq("status", "pending");
        if (paymentUpdateError) throw paymentUpdateError;
        const { error: orderUpdateError } = await db.from("orders").update({
          status: "cancelled", updated_at: new Date().toISOString(),
        }).eq("id", payment.order_id).eq("status", "pending_payment");
        if (orderUpdateError) throw orderUpdateError;
        const { error: releaseError } = await db.rpc("wm_release_pickup_window_hold", { p_order_id: payment.order_id });
        if (releaseError) throw releaseError;
      }
    } else if (event.type === "charge.refunded") {
      await processChargeRefund(db, object as StripeCharge, event.id);
    } else if (event.type === "refund.created" || event.type === "refund.updated" || event.type === "refund.failed") {
      await processRefundUpdated(db, object, event.id);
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
