import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureServerAnalyticsEvent } from "@/lib/server-analytics";
import { getSquarePlatformAccessToken, squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

type SquareMoney = { amount?: number; currency?: string };
type SquarePayment = { id: string; status: string; order_id?: string; reference_id?: string; location_id?: string; amount_money?: SquareMoney; processing_fee?: Array<{ amount_money?: SquareMoney }>; created_at?: string; updated_at?: string };
type SquareOrder = { id: string; location_id?: string; reference_id?: string; total_money?: SquareMoney; total_tax_money?: SquareMoney };
type SquareRefund = { id: string; payment_id?: string; status?: string; amount_money?: SquareMoney; app_fee_money?: SquareMoney };
type SquareWebhookEvent = {
  event_id?: string;
  merchant_id?: string;
  type?: string;
  data?: { object?: { payment?: { id?: string }; refund?: SquareRefund } };
};
type LocalPaymentRecord = { id: string; order_id: string; customer_id: string; provider_id: string | null; amount_cents: number; status: string; square_merchant_id: string | null; square_location_id: string | null };
type LocalOrderReceipt = {
  order_number: number;
  status: string;
  provider_id: string | null;
  subtotal_cents: number;
  distance_fee_cents: number | null;
  estimated_weight_lbs: number | null;
  estimated_bag_count: number | null;
  service_type: string | null;
  pickup_address: Record<string, unknown> | null;
  booking_details: Record<string, unknown> | null;
  created_at: string;
  requested_pickup_window_start: string | null;
  requested_pickup_window_end: string | null;
};

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function squareGet<T>(path: string, accessToken: string): Promise<T> {
  const response = await fetch(`${squareApiBase()}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, "Square-Version": "2026-11-18" },
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("Square resource lookup failed.");
  return data as T;
}

async function createReceipts(
  admin: ReturnType<typeof createAdminClient>,
  payment: LocalPaymentRecord,
  order: LocalOrderReceipt,
  eventId: string,
  squarePayment: SquarePayment,
  squareOrder: SquareOrder,
) {
  const { data: existingInternal, error: existingError } = await admin.from("washmate_receipts")
    .select("receipt_number").eq("order_id", payment.order_id).maybeSingle();
  if (existingError) throw existingError;

  const booking = (order.booking_details ?? {}) as Record<string, unknown>;
  const contact = (booking.contact ?? {}) as Record<string, unknown>;
  const pickup = (order.pickup_address ?? {}) as Record<string, unknown>;
  const customerName = [contact.firstName, contact.lastName].filter(Boolean).join(" ").trim();
  const pickupAddress = [pickup.address, pickup.unit, pickup.city, pickup.state, pickup.zip].filter(Boolean).join(", ");
  const paidAt = squarePayment.updated_at ?? new Date().toISOString();
  const amountCents = Number(squarePayment.amount_money?.amount ?? squareOrder.total_money?.amount ?? 0);
  const taxCents = Number(squareOrder.total_tax_money?.amount ?? 0);
  const receiptSnapshot = {
    receiptNumber: null,
    orderNumber: order.order_number,
    customerName,
    customerEmail: contact.email ?? "",
    pickupAddress,
    serviceType: order.service_type ?? "wash-fold",
    estimatedBagCount: order.estimated_bag_count,
    estimatedWeightLbs: order.estimated_weight_lbs,
    subtotalCents: order.subtotal_cents,
    distanceFeeCents: order.distance_fee_cents ?? 0,
    taxCents,
    totalCents: amountCents,
    currency: "usd",
    paymentStatus: "paid",
    squarePaymentId: squarePayment.id,
    squareOrderId: squareOrder.id,
    paidAt,
  };

  let internalReceipt = existingInternal;
  if (!internalReceipt) {
    const { data: inserted, error: insertError } = await admin.from("washmate_receipts").insert({
      payment_id: payment.id,
      order_id: payment.order_id,
      customer_id: payment.customer_id,
      amount_cents: amountCents,
      tax_cents: taxCents,
      currency: "usd",
      receipt_snapshot: { ...receiptSnapshot, bookingDetails: booking, pickupAddressRaw: pickup },
      square_event_id: eventId,
      square_payment_id: squarePayment.id,
      square_order_id: squareOrder.id,
    }).select("receipt_number").single();
    if (insertError) {
      if (insertError.code !== "23505") throw insertError;
      const retry = await admin.from("washmate_receipts").select("receipt_number").eq("order_id", payment.order_id).single();
      if (retry.error || !retry.data) throw insertError;
      internalReceipt = retry.data;
    } else {
      internalReceipt = inserted;
    }
  }

  const receiptNumber = Number(internalReceipt.receipt_number);
  const customerSnapshot = { ...receiptSnapshot, receiptNumber };
  const internalSnapshot = { ...receiptSnapshot, receiptNumber, bookingDetails: booking, pickupAddressRaw: pickup, squareEventId: eventId };
  const { error: customerReceiptError } = await admin.from("customer_receipts").upsert({
    receipt_number: receiptNumber,
    order_id: payment.order_id,
    payment_id: payment.id,
    customer_id: payment.customer_id,
    amount_cents: amountCents,
    tax_cents: taxCents,
    currency: "usd",
    receipt_snapshot: customerSnapshot,
  }, { onConflict: "order_id" });
  if (customerReceiptError) throw customerReceiptError;

  const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
  const money = (cents: unknown) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(cents ?? 0) / 100);
  const receiptHtml = (label: string, snapshot: Record<string, unknown>) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WashMate ${label} receipt #${escapeHtml(snapshot.receiptNumber)}</title>
<style>body{font:16px/1.55 Arial,sans-serif;color:#1c2c24;max-width:760px;margin:40px auto;padding:0 24px}header{border-bottom:3px solid #d8e6dd;padding-bottom:18px}h1{font-size:30px;margin:0}.muted{color:#627168}.ref{font-size:14px;letter-spacing:.08em;text-transform:uppercase}.panel{background:#f4f7f4;padding:18px;border-radius:12px;margin:22px 0}.line{display:flex;justify-content:space-between;gap:20px;padding:8px 0;border-bottom:1px solid #e5ebe6}.total{font-size:21px;font-weight:bold}.foot{margin-top:34px;font-size:12px;color:#627168}</style></head>
<body><header><div class="ref">WashMate · ${escapeHtml(label)} receipt</div><h1>Payment receipt</h1><p class="muted">Receipt #${escapeHtml(snapshot.receiptNumber)} · Order #${escapeHtml(snapshot.orderNumber)}</p></header>
<div class="panel"><strong>${escapeHtml(snapshot.customerName)}</strong><br>${escapeHtml(snapshot.customerEmail)}<br>${escapeHtml(snapshot.pickupAddress)}</div>
<div class="line"><span>Service · ${escapeHtml(snapshot.serviceType)}</span><strong>${escapeHtml(snapshot.estimatedBagCount)} bags</strong></div>
<div class="line"><span>Estimated laundry service</span><strong>${money(snapshot.subtotalCents)}</strong></div>
<div class="line"><span>Pickup &amp; delivery fee</span><strong>${money(snapshot.distanceFeeCents)}</strong></div>
<div class="line"><span>Tax</span><strong>${money(snapshot.taxCents)}</strong></div>
<div class="line total"><span>Total paid</span><strong>${money(snapshot.totalCents)}</strong></div>
<p class="muted">Payment status: Paid · ${escapeHtml(snapshot.paidAt)}</p>
<p class="foot">Keep this receipt for your records. Final laundry weight and any separately approved adjustments are handled according to WashMate's disclosed service terms.</p></body></html>`;

  const customerPath = `${payment.customer_id}/WM-${receiptNumber}.html`;
  const internalPath = `${new Date().getUTCFullYear()}/${String(new Date().getUTCMonth() + 1).padStart(2, "0")}/WM-${receiptNumber}.html`;
  const [customerFile, internalFile] = await Promise.all([
    admin.storage.from("washmate-customer-receipts").upload(customerPath, receiptHtml("Customer", customerSnapshot), { contentType: "text/html; charset=utf-8", upsert: true, cacheControl: "0" }),
    admin.storage.from("washmate-internal-records").upload(internalPath, receiptHtml("Internal archive", internalSnapshot), { contentType: "text/html; charset=utf-8", upsert: true, cacheControl: "0" }),
  ]);
  if (customerFile.error) throw customerFile.error;
  if (internalFile.error) throw internalFile.error;
  const [customerPathUpdate, internalPathUpdate] = await Promise.all([
    admin.from("customer_receipts").update({ storage_path: customerPath }).eq("order_id", payment.order_id),
    admin.from("washmate_receipts").update({ storage_path: internalPath }).eq("order_id", payment.order_id),
  ]);
  if (customerPathUpdate.error) throw customerPathUpdate.error;
  if (internalPathUpdate.error) throw internalPathUpdate.error;
}

async function reconcileRefund(admin: ReturnType<typeof createAdminClient>, refund: SquareRefund | undefined, eventId: string) {
  if (!refund?.id) return;
  const now = new Date().toISOString();
  const { data: squareRefundRecord, error: squareRefundError } = await admin.from("square_refunds")
    .select("refund_request_id,status").eq("square_refund_id", refund.id).maybeSingle();
  if (squareRefundError) throw squareRefundError;
  const terminalStatuses = ["COMPLETED", "FAILED", "REJECTED"];
  const squareStatus = squareRefundRecord?.status && terminalStatuses.includes(squareRefundRecord.status)
    ? squareRefundRecord.status
    : (refund.status ?? "");
  const status = squareStatus === "COMPLETED" ? "succeeded"
    : ["FAILED", "REJECTED"].includes(squareStatus) ? "failed" : "processing";

  let refundRequest: { id: string; payment_id: string; order_id: string; ticket_id: string; requested_amount_cents: number } | null = null;
  if (squareRefundRecord?.refund_request_id) {
    const { data, error } = await admin.from("refund_requests").update({
      status, square_refund_id: refund.id, updated_at: now,
    }).eq("id", squareRefundRecord.refund_request_id)
      .select("id,payment_id,order_id,ticket_id,requested_amount_cents").maybeSingle();
    if (error) throw error;
    refundRequest = data;
  } else {
    const { data, error } = await admin.from("refund_requests").update({
      status, square_refund_id: refund.id, updated_at: now,
    }).eq("square_refund_id", refund.id)
      .select("id,payment_id,order_id,ticket_id,requested_amount_cents").maybeSingle();
    if (error) throw error;
    refundRequest = data;
  }
  if (refundRequest) {
    const refundAmount = Number(refund.amount_money?.amount ?? 0);
    if (!Number.isSafeInteger(refundAmount) || refundAmount <= 0
        || refund.amount_money?.currency !== "USD"
        || refundAmount !== Number(refundRequest.requested_amount_cents)) {
      throw new Error("Square refund amount or currency does not match the approved WashMate refund request.");
    }
    const { error: refundUpsertError } = await admin.from("square_refunds").upsert({
      square_refund_id: refund.id,
      refund_request_id: refundRequest.id,
      payment_id: refundRequest.payment_id,
      order_id: refundRequest.order_id,
      amount_cents: refundAmount,
      app_fee_refunded_cents: Number(refund.app_fee_money?.amount ?? 0),
      status: squareStatus,
      reason: "Square refund reconciled from webhook.",
      updated_at: now,
    }, { onConflict: "square_refund_id" });
    if (refundUpsertError) throw refundUpsertError;
  }

  if (!refundRequest) {
    // A refund created directly in the Square Dashboard has no WashMate
    // refund_request_id. Still reconcile it so contractor payouts are held.
    if (!refund.payment_id) throw new Error("Square refund is not linked to a payment.");
    const { data: externalPayment, error: externalPaymentError } = await admin.from("payments")
      .select("id,order_id,customer_id,amount_cents,currency")
      .eq("payment_provider", "square").eq("square_payment_id", refund.payment_id).maybeSingle();
    if (externalPaymentError) throw externalPaymentError;
    if (!externalPayment) return; // Refund belongs to another Square transaction, not a WashMate order.

    const refundAmount = Number(refund.amount_money?.amount ?? 0);
    if (!Number.isSafeInteger(refundAmount) || refundAmount <= 0 || refund.amount_money?.currency !== "USD") {
      throw new Error("External Square refund amount or currency is invalid.");
    }
    const { error: externalUpsertError } = await admin.from("square_refunds").upsert({
      square_refund_id: refund.id,
      refund_request_id: null,
      payment_id: externalPayment.id,
      order_id: externalPayment.order_id,
      amount_cents: refundAmount,
      app_fee_refunded_cents: Number(refund.app_fee_money?.amount ?? 0),
      status: squareStatus,
      reason: "Square refund detected outside the WashMate refund workflow.",
      updated_at: now,
    }, { onConflict: "square_refund_id" });
    if (externalUpsertError) throw externalUpsertError;

    if (status === "processing" || status === "succeeded") {
      const { error: holdError } = await admin.from("contractor_earnings").update({
        status: "held",
        held_reason: "External Square refund detected; staff reconciliation required before contractor payout.",
        updated_at: now,
      }).eq("order_id", externalPayment.order_id).in("status", ["pending", "approved", "scheduled"]);
      if (holdError) throw holdError;
    } else if (status === "failed") {
      const [{ data: otherSquareRefunds, error: otherSquareError }, { data: otherRequests, error: otherRequestError }] = await Promise.all([
        admin.from("square_refunds").select("square_refund_id")
          .eq("payment_id", externalPayment.id).neq("square_refund_id", refund.id).in("status", ["PENDING", "COMPLETED"]).limit(1),
        admin.from("refund_requests").select("id")
          .eq("payment_id", externalPayment.id).in("status", ["pending_review", "approved", "processing", "succeeded"]).limit(1),
      ]);
      if (otherSquareError || otherRequestError) throw otherSquareError ?? otherRequestError;
      if (!otherSquareRefunds?.length && !otherRequests?.length) {
        const { error: releaseError } = await admin.from("contractor_earnings").update({
          status: "pending", held_reason: null, updated_at: now,
        }).eq("order_id", externalPayment.order_id).eq("status", "held").ilike("held_reason", "External Square refund%");
        if (releaseError) throw releaseError;
      }
    }

    if (status === "succeeded") {
      const [{ data: completedRefunds, error: completedError }, { data: succeededRequests, error: requestsError }] = await Promise.all([
        admin.from("square_refunds").select("square_refund_id,amount_cents")
          .eq("payment_id", externalPayment.id).eq("status", "COMPLETED"),
        admin.from("refund_requests").select("square_refund_id,requested_amount_cents")
          .eq("payment_id", externalPayment.id).eq("status", "succeeded"),
      ]);
      if (completedError || requestsError) throw completedError ?? requestsError;
      const completedIds = new Set((completedRefunds ?? []).map(row => row.square_refund_id));
      const completedSquareTotal = (completedRefunds ?? []).reduce((sum, row) => sum + Number(row.amount_cents), 0);
      const requestOnlyTotal = (succeededRequests ?? [])
        .filter(row => !row.square_refund_id || !completedIds.has(row.square_refund_id))
        .reduce((sum, row) => sum + Number(row.requested_amount_cents), 0);
      const refunded = completedSquareTotal + requestOnlyTotal;
      const paymentStatus = refunded >= Number(externalPayment.amount_cents) ? "refunded" : "partially_refunded";
      const { error: paymentUpdateError } = await admin.from("payments").update({
        status: paymentStatus, updated_at: now,
      }).eq("id", externalPayment.id);
      if (paymentUpdateError) throw paymentUpdateError;
      if (paymentStatus === "refunded") {
        const { error: orderUpdateError } = await admin.from("orders").update({
          status: "refunded", updated_at: now,
        }).eq("id", externalPayment.order_id).neq("status", "refunded");
        if (orderUpdateError) throw orderUpdateError;
      }
    }

    const { data: existingExternalEvent, error: externalEventLookupError } = await admin.from("order_events")
      .select("id").eq("order_id", externalPayment.order_id)
      .contains("metadata", { square_event_id: eventId }).maybeSingle();
    if (externalEventLookupError) throw externalEventLookupError;
    if (!existingExternalEvent) {
      const { error: externalEventError } = await admin.from("order_events").insert({
        order_id: externalPayment.order_id,
        actor_id: null,
        event_type: "external_square_refund_detected",
        from_status: null,
        to_status: null,
        message: "A Square refund was detected outside WashMate's refund workflow. Contractor payout is held pending staff reconciliation.",
        metadata: { square_event_id: eventId, square_refund_id: refund.id, square_payment_id: refund.payment_id, refund_status: squareStatus },
      });
      if (externalEventError) throw externalEventError;
    }
    return;
  }

  if (status === "processing" || status === "succeeded") {
    // Keep unpaid contractor earnings out of payout batches while a customer
    // refund is pending or completed. Paid earnings require a separately
    // reviewed adjustment; this handler never silently rewrites a paid ledger.
    const { error: holdError } = await admin.from("contractor_earnings").update({
      status: "held",
      held_reason: "Customer refund is processing or has completed; staff reconciliation required.",
      updated_at: now,
    }).eq("order_id", refundRequest.order_id).in("status", ["pending", "approved", "scheduled"]);
    if (holdError) throw holdError;
  } else if (status === "failed") {
    const { data: otherOpenRefunds, error: otherRefundError } = await admin.from("refund_requests")
      .select("id").eq("order_id", refundRequest.order_id).neq("id", refundRequest.id)
      .in("status", ["pending_review", "approved", "processing", "succeeded"]).limit(1);
    if (otherRefundError) throw otherRefundError;
    if (!otherOpenRefunds?.length) {
      const { error: releaseError } = await admin.from("contractor_earnings").update({
        status: "pending",
        held_reason: null,
        updated_at: now,
      }).eq("order_id", refundRequest.order_id).eq("status", "held").ilike("held_reason", "Customer refund%");
      if (releaseError) throw releaseError;
    }
  }

  if (status === "succeeded") {
    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("amount_cents,customer_id").eq("id", refundRequest.payment_id).single();
    if (paymentError) throw paymentError;
    const [{ data: completedRefunds, error: completedError }, { data: succeededRequests, error: requestsError }] = await Promise.all([
      admin.from("square_refunds").select("square_refund_id,amount_cents")
        .eq("payment_id", refundRequest.payment_id).eq("status", "COMPLETED"),
      admin.from("refund_requests").select("square_refund_id,requested_amount_cents")
        .eq("payment_id", refundRequest.payment_id).eq("status", "succeeded"),
    ]);
    if (completedError || requestsError) throw completedError ?? requestsError;
    const completedIds = new Set((completedRefunds ?? []).map(row => row.square_refund_id));
    const completedSquareTotal = (completedRefunds ?? []).reduce((sum, row) => sum + Number(row.amount_cents), 0);
    const requestOnlyTotal = (succeededRequests ?? [])
      .filter(row => !row.square_refund_id || !completedIds.has(row.square_refund_id))
      .reduce((sum, row) => sum + Number(row.requested_amount_cents), 0);
    const refunded = completedSquareTotal + requestOnlyTotal;
    const paymentStatus = refunded >= payment.amount_cents ? "refunded" : "partially_refunded";
    const { error: updateError } = await admin.from("payments").update({
      status: paymentStatus, updated_at: now,
    }).eq("id", refundRequest.payment_id);
    if (updateError) throw updateError;
    if (paymentStatus === "refunded") {
      const { error: orderError } = await admin.from("orders").update({
        status: "refunded", updated_at: now,
      }).eq("id", refundRequest.order_id).neq("status", "refunded");
      if (orderError) throw orderError;
    }
    await captureServerAnalyticsEvent(
      "refund",
      payment.customer_id,
      {
        transaction_id: String(refundRequest.order_id),
        value: Number(refund.amount_money?.amount ?? 0) / 100,
        currency: refund.amount_money?.currency ?? "USD",
        payment_provider: "square",
      },
      `washmate-refund-${refund.id}`,
    );
  }

  const { data: existingMessage, error: messageLookupError } = await admin.from("support_messages")
    .select("id").eq("ticket_id", refundRequest.ticket_id)
    .contains("metadata", { square_refund_id: refund.id, refund_status: status }).maybeSingle();
  if (messageLookupError) throw messageLookupError;
  if (!existingMessage) {
    const { error: messageError } = await admin.from("support_messages").insert({
      ticket_id: refundRequest.ticket_id,
      sender_type: "system",
      body: status === "succeeded" ? "Square confirmed that your approved refund was successful."
        : status === "failed" ? "Square could not complete your approved refund. WashMate staff will review the result."
        : "Your approved refund is still processing with Square.",
      metadata: { square_refund_id: refund.id, square_event_id: eventId, refund_status: status },
    });
    if (messageError) throw messageError;
  }
}

export async function POST(request: Request) {
  const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim();
  const notificationUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL?.trim();
  const environment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  if (!signatureKey || !notificationUrl || !["sandbox", "production"].includes(environment ?? "")) {
    return NextResponse.json({ error: "Square webhook is not configured." }, { status: 503 });
  }
  const eventEnvironment = request.headers.get("square-environment")?.trim().toLowerCase();
  const expectedEnvironment = environment === "sandbox" ? "sandbox" : "production";
  if (eventEnvironment && eventEnvironment !== expectedEnvironment) {
    return NextResponse.json({ error: "Square webhook environment does not match this service." }, { status: 401 });
  }

  const signature = request.headers.get("x-square-hmacsha256-signature");
  if (!signature) return NextResponse.json({ error: "Missing Square webhook signature." }, { status: 400 });
  const rawBody = await request.text();
  const expected = createHmac("sha256", signatureKey).update(notificationUrl + rawBody).digest("base64");
  if (!safeEqual(signature, expected)) return NextResponse.json({ error: "Invalid Square webhook signature." }, { status: 401 });

  let event: SquareWebhookEvent;
  try { event = JSON.parse(rawBody) as SquareWebhookEvent; } catch { return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 }); }
  if (!event.event_id || !event.type) return NextResponse.json({ error: "Invalid Square event." }, { status: 400 });
  const eventId = event.event_id;
  const eventType = event.type;

  const admin = createAdminClient();
  let platformSquare: Awaited<ReturnType<typeof getSquarePlatformAccessToken>>;
  try {
    platformSquare = await getSquarePlatformAccessToken();
  } catch {
    return NextResponse.json({ error: "WashMate's Square merchant account is not configured." }, { status: 503 });
  }
  if (event.merchant_id !== platformSquare.merchantId) {
    return NextResponse.json({ error: "Square webhook merchant does not match WashMate's merchant account." }, { status: 401 });
  }

  const { data: claimed, error: claimError } = await admin.rpc("wm_claim_square_payment_webhook", {
    p_event_id: eventId,
    p_event_type: eventType,
  });
  if (claimError) return NextResponse.json({ error: "Could not claim Square webhook event." }, { status: 500 });
  if (!claimed) return NextResponse.json({ received: true, duplicate: true });

  try {
    if (eventType === "payment.updated" || eventType === "payment.created") {
      const paymentId = event.data?.object?.payment?.id;
      if (paymentId) {
        const merchantId = event.merchant_id?.trim();
        if (!merchantId) throw new Error("Square webhook is missing the seller merchant ID.");
        if (merchantId !== platformSquare.merchantId) throw new Error("Square webhook merchant does not match WashMate.");
        const squareData = await squareGet<{ payment?: SquarePayment }>(`/v2/payments/${encodeURIComponent(paymentId)}`, platformSquare.accessToken);
        const squarePayment = squareData.payment;
        if (squarePayment?.status === "COMPLETED") {
          const { data: payment, error: paymentError } = await admin.from("payments")
            .select("id,order_id,customer_id,provider_id,amount_cents,status,square_merchant_id,square_location_id")
            .eq("payment_provider", "square").eq("id", squarePayment.reference_id ?? "").maybeSingle();
          if (paymentError) throw paymentError;
          const localPayment = payment as LocalPaymentRecord | null;
          if (!localPayment) throw new Error("WashMate payment record was not found for the Square payment.");
          {
            if (localPayment.square_merchant_id !== platformSquare.merchantId) throw new Error("Square payment belongs to a different merchant account.");
            const expectedLocationId = platformSquare.locationId;
            if (localPayment.square_location_id !== expectedLocationId || squarePayment.location_id !== expectedLocationId) {
              throw new Error("Square payment did not match the WashMate merchant location.");
            }
            let squareOrder: SquareOrder;
            if (squarePayment.order_id) {
              const orderData = await squareGet<{ order?: SquareOrder }>(`/v2/orders/${encodeURIComponent(squarePayment.order_id)}`, platformSquare.accessToken);
              if (!orderData.order || orderData.order.location_id !== expectedLocationId || orderData.order.reference_id !== localPayment.id) {
                throw new Error("Square order did not match the WashMate payment reference or configured location.");
              }
              squareOrder = orderData.order;
            } else {
              squareOrder = { id: squarePayment.id, location_id: expectedLocationId, reference_id: localPayment.id, total_money: squarePayment.amount_money, total_tax_money: { amount: 0, currency: "USD" } };
            }
            const paidAmount = Number(squarePayment.amount_money?.amount ?? -1);
            const orderTotal = Number(squareOrder.total_money?.amount ?? -2);
            const taxAmount = Number(squareOrder.total_tax_money?.amount ?? 0);
            if (squarePayment.amount_money?.currency !== "USD" || squareOrder.total_money?.currency !== "USD" ||
                !Number.isSafeInteger(paidAmount) || paidAmount <= 0 || paidAmount !== orderTotal || orderTotal !== Number(localPayment.amount_cents)) {
              throw new Error("Square payment amount did not match the WashMate order.");
            }
            const now = new Date().toISOString();
            const { error: paymentUpdateError } = await admin.from("payments").update({
              status: "succeeded",
              amount_cents: paidAmount,
              tax_cents: taxAmount,
              square_payment_id: squarePayment.id,
              square_merchant_id: platformSquare.merchantId,
              square_location_id: platformSquare.locationId,
              square_application_fee_cents: 0,
              square_processing_fee_cents: (squarePayment.processing_fee ?? [])
                .reduce((sum, fee) => sum + Number(fee.amount_money?.amount ?? 0), 0),
              updated_at: now,
            }).eq("id", localPayment.id).eq("payment_provider", "square");
            if (paymentUpdateError) throw paymentUpdateError;
            const { data: orderDataLocal, error: orderLookupError } = await admin.from("orders")
              .select("order_number,status,provider_id,subtotal_cents,distance_fee_cents,estimated_weight_lbs,estimated_bag_count,service_type,pickup_address,booking_details,created_at,requested_pickup_window_start,requested_pickup_window_end")
              .eq("id", localPayment.order_id).single();
            if (orderLookupError || !orderDataLocal) throw new Error("WashMate order was not found for the confirmed Square payment.");
            const localOrder = orderDataLocal as LocalOrderReceipt;
            if (!localPayment.provider_id || localPayment.provider_id !== localOrder.provider_id) {
              throw new Error("The paid order's contractor assignment does not match its payment record.");
            }
            await captureServerAnalyticsEvent(
              "purchase",
              localPayment.customer_id,
              {
                transaction_id: String(localOrder.order_number),
                order_number: localOrder.order_number,
                value: paidAmount / 100,
                currency: "USD",
                payment_provider: "square",
                platform: String((localOrder.booking_details as Record<string, unknown> | null)?.platform ?? "web"),
              },
              `washmate-purchase-${localPayment.id}`,
              squarePayment.created_at ?? localOrder.created_at,
            );
            if (["cancelled", "refunded"].includes(localOrder.status)) {
              const { data: existingOrderEvent, error: eventLookupError } = await admin.from("order_events")
                .select("id").eq("order_id", localPayment.order_id)
                .contains("metadata", { square_event_id: eventId }).maybeSingle();
              if (eventLookupError) throw eventLookupError;
              if (!existingOrderEvent) {
                const { error: eventInsertError } = await admin.from("order_events").insert({
                  order_id: localPayment.order_id,
                  actor_id: null,
                  event_type: "payment_captured_after_order_cancelled",
                  from_status: localOrder.status,
                  to_status: localOrder.status,
                  message: "Square confirmed a customer payment after this order was cancelled or refunded. Staff refund reconciliation is required; no contractor earning was created.",
                  metadata: { square_event_id: eventId, square_payment_id: squarePayment.id, payment_captured_after_cancellation: true },
                });
                if (eventInsertError) throw eventInsertError;
              }
            } else {
              const { error: orderUpdateError } = await admin.from("orders").update({
                status: "pickup_scheduled", pickup_window_start: orderDataLocal.requested_pickup_window_start, pickup_window_end: orderDataLocal.requested_pickup_window_end, tax_cents: taxAmount, total_cents: paidAmount, updated_at: now,
              }).eq("id", localPayment.order_id).eq("status", "pending_payment");
              if (orderUpdateError) throw orderUpdateError;
              const { error: pickupHoldError } = await admin.from("pickup_window_holds").update({ status: "confirmed", confirmed_at: now, updated_at: now }).eq("order_id", localPayment.order_id).eq("status", "held");
              if (pickupHoldError) throw pickupHoldError;
              const { error: earningError } = await admin.rpc("wm_create_contractor_earning_for_paid_order", {
                p_order_id: localPayment.order_id,
              });
              if (earningError) throw earningError;
              await createReceipts(admin, localPayment, localOrder, eventId, squarePayment, squareOrder);
            }
          }
        } else if (squarePayment && (squarePayment.status === "FAILED" || squarePayment.status === "CANCELED")) {
          const nextStatus = squarePayment.status === "CANCELED" ? "cancelled" : "failed";
          const { data: failedPayment, error: failedLookupError } = await admin.from("payments")
            .select("order_id,provider_id,square_merchant_id,square_location_id").eq("payment_provider", "square").eq("id", squarePayment.reference_id ?? "").maybeSingle();
          if (failedLookupError) throw failedLookupError;
          if (!failedPayment) throw new Error("WashMate payment record was not found for the failed Square payment.");
          if (failedPayment.square_merchant_id !== platformSquare.merchantId || failedPayment.square_location_id !== platformSquare.locationId) {
            throw new Error("Failed Square payment does not belong to WashMate's configured merchant location.");
          }
          const { error } = await admin.from("payments").update({ status: nextStatus, updated_at: new Date().toISOString() })
            .eq("payment_provider", "square").eq("id", squarePayment.reference_id ?? "").eq("status", "pending");
          if (error) throw error;
          if (failedPayment) {
            const { error: orderError } = await admin.from("orders").update({
              status: "cancelled", updated_at: new Date().toISOString(),
            }).eq("id", failedPayment.order_id).eq("status", "pending_payment");
            if (orderError) throw orderError;
            await admin.rpc("wm_release_pickup_window_hold", { p_order_id: failedPayment.order_id });
          }
        } else if (squarePayment?.reference_id) {
          const { data: pendingPayment, error: pendingLookupError } = await admin.from("payments")
            .select("provider_id,square_merchant_id,square_location_id").eq("payment_provider", "square").eq("id", squarePayment.reference_id).maybeSingle();
          if (pendingLookupError) throw pendingLookupError;
          if (!pendingPayment) throw new Error("WashMate payment record was not found for the pending Square payment.");
          if (pendingPayment.square_merchant_id !== platformSquare.merchantId || pendingPayment.square_location_id !== platformSquare.locationId) {
            throw new Error("Pending Square payment does not belong to WashMate's configured merchant location.");
          }
          const { error } = await admin.from("payments").update({ status: "processing", updated_at: new Date().toISOString() })
            .eq("payment_provider", "square").eq("id", squarePayment.reference_id).eq("status", "pending");
          if (error) throw error;
        }
      }
    } else if (eventType === "refund.updated") {
      await reconcileRefund(admin, event.data?.object?.refund, eventId);
    }

    const { error } = await admin.from("payment_webhook_events").update({
      processing_status: "processed", processed_at: new Date().toISOString(), processing_started_at: null, error_message: null,
    }).eq("square_event_id", eventId);
    if (error) throw error;
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error(JSON.stringify({ event: "washmate_square_webhook_processing_failed", squareEventId: eventId, errorType: error instanceof Error ? error.name : "UnknownError" }));
    await admin.from("payment_webhook_events").update({
      processing_status: "failed",
      processing_started_at: null,
      error_message: error instanceof Error ? error.message.slice(0, 500) : "Unknown processing error",
    }).eq("square_event_id", eventId);
    return NextResponse.json({ error: "Square webhook processing failed; Square may retry." }, { status: 500 });
  }
}
