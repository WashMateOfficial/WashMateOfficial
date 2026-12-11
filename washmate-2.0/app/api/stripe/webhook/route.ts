import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secretKey || !secretKey.startsWith("sk_test_") || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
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
  const { error: eventInsertError } = await admin.from("payment_webhook_events").insert({
    stripe_event_id: event.id,
    event_type: event.type,
    processing_status: "processing",
  });
  if (eventInsertError?.code === "23505") return NextResponse.json({ received: true, duplicate: true });
  if (eventInsertError) return NextResponse.json({ error: "Could not record webhook event." }, { status: 500 });

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        const { data: payment, error: paymentLookupError } = await admin.from("payments")
          .select("id,order_id,customer_id,amount_cents")
          .eq("stripe_checkout_session_id", session.id).single();
        if (paymentLookupError || !payment) throw new Error("Matching pending payment record was not found.");
        if (session.metadata?.order_id !== payment.order_id ||
            session.metadata?.customer_id !== payment.customer_id ||
            session.amount_total !== payment.amount_cents ||
            session.currency?.toLowerCase() !== "usd") {
          throw new Error("Stripe payment details did not match the saved WashMate order.");
        }
        const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
        const { error: paymentUpdateError } = await admin.from("payments").update({
          status: "succeeded",
          stripe_payment_intent_id: paymentIntentId,
          updated_at: new Date().toISOString(),
        }).eq("id", payment.id);
        if (paymentUpdateError) throw paymentUpdateError;
        const { error: orderUpdateError } = await admin.from("orders").update({
          status: "placed",
          updated_at: new Date().toISOString(),
        }).eq("id", payment.order_id).eq("status", "pending_payment");
        if (orderUpdateError) throw orderUpdateError;
      }
    } else if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      const nextStatus = event.type === "checkout.session.expired" ? "expired" : "failed";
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
