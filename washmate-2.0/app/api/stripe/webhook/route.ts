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
