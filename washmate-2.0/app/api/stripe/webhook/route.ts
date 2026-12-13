import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureServerAnalyticsEvent } from "@/lib/posthog-server";

export const runtime = "nodejs";

async function reconcileStripeRefund(admin: ReturnType<typeof createAdminClient>, stripeRefund: Stripe.Refund, eventId: string) {
  const requestId = stripeRefund.metadata?.washmate_refund_request_id;
  let lookup = admin.from("refund_requests")
    .select("id,payment_id,order_id,ticket_id")
    .eq("stripe_refund_id", stripeRefund.id);
  if (requestId) lookup = admin.from("refund_requests")
    .select("id,payment_id,order_id,ticket_id")
    .eq("id", requestId);
  const { data: refundRequest, error: lookupError } = await lookup.maybeSingle();
  if (lookupError) throw lookupError;
  // Ignore Stripe refunds that were not created by WashMate; this endpoint may
  // receive other account-level refund events.
  if (!refundRequest) return;

  const status = stripeRefund.status === "succeeded" ? "succeeded"
    : ["failed", "canceled"].includes(stripeRefund.status ?? "") ? "failed" : "processing";
  const { error: updateError } = await admin.from("refund_requests").update({
    status,
    stripe_refund_id: stripeRefund.id,
    updated_at: new Date().toISOString(),
  }).eq("id", refundRequest.id);
  if (updateError) throw updateError;

  if (status === "succeeded") {
    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("amount_cents,payment_provider,customer_id").eq("id", refundRequest.payment_id).single();
    if (paymentError) throw paymentError;
    if (payment.payment_provider !== "stripe") throw new Error("Stripe refund is linked to a non-Stripe payment.");
    const { data: completed, error: completedError } = await admin.from("refund_requests")
      .select("requested_amount_cents").eq("payment_id", refundRequest.payment_id).eq("status", "succeeded");
    if (completedError) throw completedError;
    const refunded = (completed ?? []).reduce((sum, row) => sum + Number(row.requested_amount_cents), 0);
    const paymentStatus = refunded >= Number(payment.amount_cents) ? "refunded" : "partially_refunded";
    const { error: paymentUpdateError } = await admin.from("payments").update({
      status: paymentStatus, updated_at: new Date().toISOString(),
    }).eq("id", refundRequest.payment_id).eq("payment_provider", "stripe");
    if (paymentUpdateError) throw paymentUpdateError;
    if (paymentStatus === "refunded") {
      const { error: orderError } = await admin.from("orders").update({
        status: "refunded", updated_at: new Date().toISOString(),
      }).eq("id", refundRequest.order_id).neq("status", "refunded");
      if (orderError) throw orderError;
    }
    await captureServerAnalyticsEvent("payment_refunded", payment.customer_id, {
      $insert_id: "stripe-event-" + eventId,
      refund_amount: Number(stripeRefund.amount ?? 0) / 100,
      currency: String(stripeRefund.currency ?? "usd").toUpperCase(),
      app_environment: process.env.NEXT_PUBLIC_APP_ENV ?? "unknown",
    });
  }

  const { error: messageError } = await admin.from("support_messages").insert({
    ticket_id: refundRequest.ticket_id,
    sender_type: "system",
    body: status === "succeeded" ? "Stripe confirmed that your approved refund was successful."
      : status === "failed" ? "Stripe could not complete your approved refund. WashMate staff will review the result."
      : "Your approved refund is still processing with Stripe.",
    metadata: { stripe_refund_id: stripeRefund.id, stripe_event_id: eventId, refund_status: status },
  });
  if (messageError) throw messageError;
}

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

  const admin = createAdminClient();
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
    if (event.type === "checkout.session.completed" && (event.data.object as Stripe.Checkout.Session).mode === "subscription") {
      const session = event.data.object as Stripe.Checkout.Session;
      const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
      const customerId = session.metadata?.washmate_customer_id ?? session.client_reference_id;
      if (!subscriptionId || !customerId) throw new Error("Membership checkout is missing its WashMate customer or subscription reference.");
      const subscriptionResponse = await stripe.subscriptions.retrieve(subscriptionId);
      const subscription = subscriptionResponse.data;
      const stripeCustomerId = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
      const { error: membershipError } = await admin.from("customer_memberships").upsert({
        customer_id: customerId,
        stripe_customer_id: stripeCustomerId,
        stripe_subscription_id: subscription.id,
        status: subscription.status,
        current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
        trial_end: subscription.trial_end ? new Date(subscription.trial_end * 1000).toISOString() : null,
        cancel_at_period_end: subscription.cancel_at_period_end,
        discount_percent: 10,
        updated_at: new Date().toISOString(),
      }, { onConflict: "customer_id" });
      if (membershipError) throw membershipError;
    } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      const customerId = subscription.metadata?.washmate_customer_id;
      if (customerId) {
        const { error: membershipError } = await admin.from("customer_memberships").upsert({
          customer_id: customerId,
          stripe_customer_id: typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id,
          stripe_subscription_id: subscription.id,
          status: subscription.status,
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
          trial_end: subscription.trial_end ? new Date(subscription.trial_end * 1000).toISOString() : null,
          cancel_at_period_end: subscription.cancel_at_period_end,
          discount_percent: 10,
          updated_at: new Date().toISOString(),
        }, { onConflict: "customer_id" });
        if (membershipError) throw membershipError;
      }
    } else if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        const { data: payment, error: paymentLookupError } = await admin.from("payments")
          .select("id,order_id,customer_id,amount_cents,tax_cents,status,payment_provider")
          .eq("payment_provider", "stripe").eq("stripe_checkout_session_id", session.id).single();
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
        const { data: pickupHold, error: pickupHoldLookupError } = await admin.from("pickup_window_holds")
          .select("id").eq("order_id", payment.order_id).maybeSingle();
        if (pickupHoldLookupError) throw pickupHoldLookupError;
        let pickupHoldStatus: string | null = null;
        if (pickupHold) {
          const { data: confirmedStatus, error: confirmHoldError } = await admin.rpc("wm_confirm_pickup_window_hold", {
            p_order_id: payment.order_id,
            p_customer_id: payment.customer_id,
          });
          if (confirmHoldError) throw confirmHoldError;
          pickupHoldStatus = String(confirmedStatus ?? "");
          if (pickupHoldStatus === "manual_review") {
            // Payment is real, but the temporary reservation expired before Stripe's
            // success webhook arrived. Keep it out of dispatch for manual resolution.
            console.error("WashMate paid order requires pickup-window review", payment.order_id);
          } else if (pickupHoldStatus !== "confirmed") {
            throw new Error("Pickup window could not be confirmed after payment.");
          }
        }
        const { error: orderUpdateError } = await admin.from("orders").update({
          // Paid orders without a reserved pickup time remain out of dispatch.
          status: pickupHold ? "placed" : "pending_payment",
          tax_cents: actualTax,
          total_cents: actualTotal,
          updated_at: now,
        }).eq("id", payment.order_id).eq("status", "pending_payment");
        if (orderUpdateError) throw orderUpdateError;

        const { data: order, error: orderLookupError } = await admin.from("orders")
          .select("order_number,subtotal_cents,distance_fee_cents,estimated_weight_lbs,estimated_bag_count,service_type,pickup_address,booking_details,created_at,requested_pickup_window_start,requested_pickup_window_end")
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
          pickupWindowStart: order.requested_pickup_window_start ?? null,
          pickupWindowEnd: order.requested_pickup_window_end ?? null,
          pickupWindowStatus: pickupHoldStatus,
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
        const pickupWindowHtml = (snapshot: Record<string, unknown>) => snapshot.pickupWindowStart
          ? `<br>Requested pickup: ${escapeHtml(new Date(String(snapshot.pickupWindowStart)).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }))} – ${escapeHtml(new Date(String(snapshot.pickupWindowEnd ?? snapshot.pickupWindowStart)).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }))} CT`
          : "";
        const receiptHtml = (label: string, snapshot: Record<string, unknown>) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WashMate ${label} receipt #${escapeHtml(snapshot.receiptNumber)}</title>
<style>body{font:16px/1.55 Arial,sans-serif;color:#1c2c24;max-width:760px;margin:40px auto;padding:0 24px}header{border-bottom:3px solid #d8e6dd;padding-bottom:18px}h1{font-size:30px;margin:0}small,.muted{color:#627168}.ref{font-size:14px;letter-spacing:.08em;text-transform:uppercase}.panel{background:#f4f7f4;padding:18px;border-radius:12px;margin:22px 0}.line{display:flex;justify-content:space-between;gap:20px;padding:8px 0;border-bottom:1px solid #e5ebe6}.total{font-size:21px;font-weight:bold}.foot{margin-top:34px;font-size:12px;color:#627168}</style></head>
<body><header><div class="ref">WashMate · ${escapeHtml(label)} receipt</div><h1>Payment receipt</h1><p class="muted">Receipt #${escapeHtml(snapshot.receiptNumber)} · Order #${escapeHtml(snapshot.orderNumber)}</p></header>
<div class="panel"><strong>${escapeHtml(snapshot.customerName)}</strong><br>${escapeHtml(snapshot.customerEmail)}<br>${escapeHtml(snapshot.pickupAddress)}${pickupWindowHtml(snapshot)}</div>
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
        await captureServerAnalyticsEvent("payment_succeeded", payment.customer_id, {
          $insert_id: "stripe-event-" + event.id,
          $session_id: session.metadata?.posthog_session_id || undefined,
          revenue: actualTotal / 100,
          currency: String(session.currency ?? "usd").toUpperCase(),
          service_type: String(order.service_type ?? "wash-fold"),
          app_environment: process.env.NEXT_PUBLIC_APP_ENV ?? "unknown",
        });
      }
    } else if (event.type === "refund.updated" || event.type === "refund.failed") {
      const stripeRefund = event.data.object as Stripe.Refund;
      await reconcileStripeRefund(admin, stripeRefund, event.id);
    } else if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      // The payments.status constraint allows cancelled, not expired.
      const nextStatus = event.type === "checkout.session.expired" ? "cancelled" : "failed";
      const { data: pendingPayment, error: paymentLookupError } = await admin.from("payments")
        .select("order_id").eq("stripe_checkout_session_id", session.id).maybeSingle();
      if (paymentLookupError) throw paymentLookupError;
      if (pendingPayment?.order_id) {
        const { error: releaseError } = await admin.rpc("wm_release_pickup_window_hold", {
          p_order_id: pendingPayment.order_id,
        });
        if (releaseError) throw releaseError;
      }
      const { error } = await admin.from("payments").update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("stripe_checkout_session_id", session.id).eq("status", "pending");
      if (error) throw error;
      if (pendingPayment?.order_id) {
        const { error: cancelOrderError } = await admin.from("orders")
          .update({ status: "cancelled", updated_at: new Date().toISOString() })
          .eq("id", pendingPayment.order_id).eq("status", "pending_payment");
        if (cancelOrderError) throw cancelOrderError;
      }
      await captureServerAnalyticsEvent(
        event.type === "checkout.session.expired" ? "checkout_expired" : "checkout_payment_failed",
        session.metadata?.customer_id ?? "",
        {
          $insert_id: "stripe-event-" + event.id,
          $session_id: session.metadata?.posthog_session_id || undefined,
          app_environment: process.env.NEXT_PUBLIC_APP_ENV ?? "unknown",
        },
      );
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
