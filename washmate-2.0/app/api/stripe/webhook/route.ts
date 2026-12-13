import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
  if (isPreviewHost && !secretKey?.startsWith("sk_test_")) {
    return NextResponse.json({ error: "The WashMate preview accepts test-mode Stripe webhooks only." }, { status: 503 });
  }
  if (!secretKey || (!secretKey.startsWith("sk_test_") && !secretKey.startsWith("sk_live_")) || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
    return NextResponse.json({ error: "Webhook is not configured." }, { status: 503 });
  }

  const stripe = new Stripe(secretKey);
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing Stripe signature." }, { status: 400 });
  const rawBody = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch {
    return NextResponse.json({ error: "Invalid Stripe signature." }, { status: 400 });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: existingEvent, error: existingError } = await admin.from("payment_webhook_events")
    .select("processing_status").eq("stripe_event_id", event.id).maybeSingle();
  if (existingError) return NextResponse.json({ error: "Could not inspect webhook event." }, { status: 500 });
  if (existingEvent?.processing_status === "processed") return NextResponse.json({ received: true, duplicate: true });

  if (!existingEvent) {
    const { error: insertError } = await admin.from("payment_webhook_events").insert({
      stripe_event_id: event.id,
      event_type: event.type,
      processing_status: "processing",
    });
    if (insertError && insertError.code !== "23505") return NextResponse.json({ error: "Could not record webhook event." }, { status: 500 });
  } else {
    const { error: retryError } = await admin.from("payment_webhook_events").update({
      processing_status: "processing",
      error_message: null,
    }).eq("stripe_event_id", event.id);
    if (retryError) return NextResponse.json({ error: "Could not retry webhook event." }, { status: 500 });
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        const { data: payment, error: paymentLookupError } = await admin.from("payments")
          .select("id,order_id,customer_id,amount_cents,tax_cents,status")
          .eq("stripe_checkout_session_id", session.id).single();
        if (paymentLookupError || !payment) throw new Error("Matching pending payment record was not found.");
        const expectedBase = payment.amount_cents - (payment.tax_cents ?? 0);
        const actualTotal = session.amount_total ?? 0;
        const actualTax = session.total_details?.amount_tax ?? 0;
        if (session.mode !== "payment" ||
            session.metadata?.order_id !== payment.order_id ||
            session.metadata?.payment_id !== payment.id ||
            session.metadata?.customer_id !== payment.customer_id ||
            actualTotal !== expectedBase + actualTax ||
            session.currency?.toLowerCase() !== "usd") {
          throw new Error("Stripe payment details did not match the saved WashMate order.");
        }
        const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
        const now = new Date().toISOString();
        const { error: paymentUpdateError } = await admin.from("payments").update({
          status: "succeeded",
          amount_cents: actualTotal,
          tax_cents: actualTax,
          stripe_payment_intent_id: paymentIntentId,
          updated_at: now,
        }).eq("id", payment.id);
        if (paymentUpdateError) throw paymentUpdateError;
        const { error: orderUpdateError } = await admin.from("orders").update({
          status: "placed",
          tax_cents: actualTax,
          total_cents: actualTotal,
          updated_at: now,
        }).eq("id", payment.order_id).eq("status", "pending_payment");
        if (orderUpdateError) throw orderUpdateError;

        const { data: order, error: orderLookupError } = await admin.from("orders")
          .select("order_number,subtotal_cents,distance_fee_cents,estimated_weight_lbs,estimated_bag_count,service_type,pickup_address,booking_details,created_at")
          .eq("id", payment.order_id).single();
        if (orderLookupError || !order) throw new Error("The paid WashMate order could not be loaded for receipt creation.");

        const booking = (order.booking_details ?? {}) as Record<string, unknown>;
        const contact = (booking.contact ?? {}) as Record<string, unknown>;
        const pickup = (order.pickup_address ?? {}) as Record<string, unknown>;
        const customerName = [contact.firstName, contact.lastName].filter(Boolean).join(" ").trim();
        const pickupAddress = [pickup.address, pickup.unit, pickup.city, pickup.state, pickup.zip].filter(Boolean).join(", ");
        const paidAt = new Date().toISOString();
        const receiptSnapshot = {
          receiptNumber: null,
          orderNumber: order.order_number,
          customerName,
          customerEmail: contact.email ?? session.customer_details?.email ?? session.customer_email ?? "",
          pickupAddress,
          serviceType: order.service_type ?? "wash-fold",
          estimatedBagCount: order.estimated_bag_count,
          estimatedWeightLbs: order.estimated_weight_lbs,
          subtotalCents: order.subtotal_cents,
          distanceFeeCents: order.distance_fee_cents ?? 0,
          taxCents: actualTax,
          totalCents: actualTotal,
          currency: "usd",
          paymentStatus: "paid",
          paymentIntentId,
          checkoutSessionId: session.id,
          paidAt,
        };

        // Allocate the receipt number once in WashMate's internal archive. The
        // unique order constraint makes webhook retries idempotent.
        const { data: existingInternalReceipt, error: internalLookupError } = await admin.from("washmate_receipts")
          .select("receipt_number").eq("order_id", payment.order_id).maybeSingle();
        if (internalLookupError) throw internalLookupError;
        let internalReceipt = existingInternalReceipt;
        if (!internalReceipt) {
          const { data: insertedInternal, error: insertInternalError } = await admin.from("washmate_receipts").insert({
            payment_id: payment.id,
            order_id: payment.order_id,
            customer_id: payment.customer_id,
            amount_cents: actualTotal,
            tax_cents: actualTax,
            currency: "usd",
            receipt_snapshot: { ...receiptSnapshot, bookingDetails: booking, pickupAddressRaw: pickup },
            stripe_event_id: event.id,
            stripe_payment_intent_id: paymentIntentId,
            stripe_checkout_session_id: session.id,
          }).select("receipt_number").single();
          if (insertInternalError) {
            if (insertInternalError.code !== "23505") throw insertInternalError;
            const retryLookup = await admin.from("washmate_receipts").select("receipt_number").eq("order_id", payment.order_id).single();
            if (retryLookup.error || !retryLookup.data) throw insertInternalError;
            internalReceipt = retryLookup.data;
          } else {
            internalReceipt = insertedInternal;
          }
        }
        const receiptNumber = Number(internalReceipt.receipt_number);
        const customerSnapshot = { ...receiptSnapshot, receiptNumber };
        const internalSnapshot = { ...receiptSnapshot, receiptNumber, bookingDetails: booking, pickupAddressRaw: pickup, stripeEventId: event.id };

        const { error: customerReceiptError } = await admin.from("customer_receipts").upsert({
          receipt_number: receiptNumber,
          order_id: payment.order_id,
          payment_id: payment.id,
          customer_id: payment.customer_id,
          amount_cents: actualTotal,
          tax_cents: actualTax,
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
<style>body{font:16px/1.55 Arial,sans-serif;color:#1c2c24;max-width:760px;margin:40px auto;padding:0 24px}header{border-bottom:3px solid #d8e6dd;padding-bottom:18px}h1{font-size:30px;margin:0}small,.muted{color:#627168}.ref{font-size:14px;letter-spacing:.08em;text-transform:uppercase}.panel{background:#f4f7f4;padding:18px;border-radius:12px;margin:22px 0}.line{display:flex;justify-content:space-between;gap:20px;padding:8px 0;border-bottom:1px solid #e5ebe6}.total{font-size:21px;font-weight:bold}.foot{margin-top:34px;font-size:12px;color:#627168}</style></head>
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
    } else if (event.type === "refund.updated" || event.type === "refund.failed") {
      const stripeRefund = event.data.object as Stripe.Refund;
      const requestId = stripeRefund.metadata?.washmate_refund_request_id;
      if (requestId) {
        const refundStatus = stripeRefund.status === "succeeded" ? "succeeded"
          : stripeRefund.status === "failed" || event.type === "refund.failed" ? "failed" : "processing";
        const { data: priorRefundRequest, error: priorRefundLookupError } = await admin.from("refund_requests")
          .select("status").eq("id", requestId).maybeSingle();
        if (priorRefundLookupError) throw priorRefundLookupError;
        const { data: refundRequest, error: refundUpdateError } = await admin.from("refund_requests").update({
          status: refundStatus,
          stripe_refund_id: stripeRefund.id,
          updated_at: new Date().toISOString(),
        }).eq("id", requestId).select("payment_id,order_id,ticket_id").maybeSingle();
        if (refundUpdateError) throw refundUpdateError;
        if (refundRequest && refundStatus === "succeeded") {
          const { data: payment, error: paymentError } = await admin.from("payments")
            .select("amount_cents").eq("id", refundRequest.payment_id).single();
          if (paymentError) throw paymentError;
          const { data: completedRefunds, error: completedError } = await admin.from("refund_requests")
            .select("requested_amount_cents").eq("payment_id", refundRequest.payment_id).eq("status", "succeeded");
          if (completedError) throw completedError;
          const refundedTotal = (completedRefunds ?? []).reduce((sum, row) => sum + row.requested_amount_cents, 0);
          const nextPaymentStatus = refundedTotal >= payment.amount_cents ? "refunded" : "partially_refunded";
          const { error: paymentStatusError } = await admin.from("payments").update({
            status: nextPaymentStatus, updated_at: new Date().toISOString(),
          }).eq("id", refundRequest.payment_id);
          if (paymentStatusError) throw paymentStatusError;
          if (nextPaymentStatus === "refunded") {
            const { error: orderStatusError } = await admin.from("orders").update({
              status: "refunded", updated_at: new Date().toISOString(),
            }).eq("id", refundRequest.order_id).neq("status", "refunded");
            if (orderStatusError) throw orderStatusError;
          }
        }
        if (refundRequest && priorRefundRequest?.status !== refundStatus) {
          const statusMessage = refundStatus === "succeeded"
            ? "Stripe confirmed that your approved refund was successful."
            : refundStatus === "failed"
              ? "Stripe could not complete your approved refund. WashMate staff will review the result."
              : "Your approved refund is still processing with Stripe.";
          const { error: statusMessageError } = await admin.from("support_messages").insert({
            ticket_id: refundRequest.ticket_id, sender_type: "system", body: statusMessage,
            metadata: { stripe_refund_id: stripeRefund.id, stripe_event_id: event.id, refund_status: refundStatus },
          });
          if (statusMessageError) throw statusMessageError;

          if (refundStatus === "succeeded" || refundStatus === "failed") {
            const { data: ticket, error: ticketError } = await admin.from("support_tickets")
              .select("customer_email,ticket_number,subject").eq("id", refundRequest.ticket_id).single();
            if (ticketError) throw ticketError;
            const resendKey = process.env.RESEND_API_KEY?.trim();
            const fromAddress = process.env.RESEND_FROM_EMAIL?.trim();
            if (resendKey && fromAddress) {
              const notification = await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                  from: fromAddress,
                  to: [ticket.customer_email],
                  subject: `WashMate refund update · Ticket #${ticket.ticket_number}`,
                  text: statusMessage + "\\n\\nSign in to WashMate to review your support ticket.",
                }),
              });
              if (!notification.ok) console.error("WashMate refund status email was not accepted", notification.status);
            }
          }
        }
      }
    } else if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      // The payments.status constraint allows cancelled, not expired.
      const nextStatus = event.type === "checkout.session.expired" ? "cancelled" : "failed";
      const { error } = await admin.from("payments").update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("stripe_checkout_session_id", session.id).eq("status", "pending");
      if (error) throw error;
    }

    const { error: eventUpdateError } = await admin.from("payment_webhook_events").update({
      processing_status: "processed",
      processed_at: new Date().toISOString(),
      error_message: null,
    }).eq("stripe_event_id", event.id);
    if (eventUpdateError) throw eventUpdateError;
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("WashMate webhook processing failed", event.id, error);
    await admin.from("payment_webhook_events").update({
      processing_status: "failed",
      error_message: error instanceof Error ? error.message.slice(0, 1000) : "Unknown processing error",
    }).eq("stripe_event_id", event.id);
    return NextResponse.json({ error: "Webhook processing failed; Stripe may retry." }, { status: 500 });
  }
}
