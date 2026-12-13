import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const { id } = await context.params;
  const { data: refund, error } = await admin.from("refund_requests")
    .select("id,ticket_id,payment_id,order_id,requested_amount_cents,status,stripe_refund_id")
    .eq("id", id).maybeSingle();
  if (error || !refund) return NextResponse.json({ error: "Refund request not found." }, { status: 404 });
  if (!["approved","failed"].includes(refund.status)) return NextResponse.json({ error: "Only a human-approved refund can be issued." }, { status: 409 });
  if (refund.stripe_refund_id) return NextResponse.json({ error: "A Stripe refund has already been created for this request." }, { status: 409 });

  const secret = process.env.STRIPE_SECRET_KEY?.trim();
  const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
  if (!secret || (!secret.startsWith("sk_test_") && !secret.startsWith("sk_live_"))) {
    return NextResponse.json({ error: "Stripe refunds are not configured. The approved request remains on hold." }, { status: 503 });
  }
  if (isPreviewHost && !secret.startsWith("sk_test_")) {
    return NextResponse.json({ error: "The WashMate preview can issue test-mode refunds only. No live refund was attempted." }, { status: 503 });
  }
  const { data: payment, error: paymentError } = await admin.from("payments")
    .select("stripe_payment_intent_id,amount_cents,status").eq("id", refund.payment_id).single();
  if (paymentError || !payment?.stripe_payment_intent_id || !["succeeded","partially_refunded"].includes(payment.status)) {
    return NextResponse.json({ error: "The original Stripe payment could not be verified. No refund was issued." }, { status: 409 });
  }

  const { data: locked, error: lockError } = await admin.from("refund_requests").update({
    status: "processing", updated_at: new Date().toISOString(),
  }).eq("id", refund.id).eq("status", refund.status).select("id").maybeSingle();
  if (lockError) return NextResponse.json({ error: "Could not reserve this approved refund for processing." }, { status: 500 });
  if (!locked) return NextResponse.json({ error: "Another staff action already changed this refund. Refresh the review queue." }, { status: 409 });
  const stripe = new Stripe(secret);
  try {
    const stripeRefund = await stripe.refunds.create({
      payment_intent: payment.stripe_payment_intent_id,
      amount: refund.requested_amount_cents,
      reason: "requested_by_customer",
      metadata: { washmate_refund_request_id: refund.id, washmate_order_id: refund.order_id },
    }, { idempotencyKey: `washmate-refund-${refund.id}` });
    const nextStatus = stripeRefund.status === "succeeded" ? "succeeded" : stripeRefund.status === "failed" ? "failed" : "processing";
    const { error: updateError } = await admin.from("refund_requests").update({
      status: nextStatus, stripe_refund_id: stripeRefund.id, updated_at: new Date().toISOString(),
    }).eq("id", refund.id);
    if (updateError) throw updateError;
    if (nextStatus === "succeeded") {
      const { data: completedRefunds, error: completedError } = await admin.from("refund_requests")
        .select("requested_amount_cents").eq("payment_id", refund.payment_id).eq("status", "succeeded");
      if (completedError) throw completedError;
      const refundedTotal = (completedRefunds ?? []).reduce((sum, row) => sum + row.requested_amount_cents, 0);
      const paymentStatus = refundedTotal >= payment.amount_cents ? "refunded" : "partially_refunded";
      const { error: paymentStatusError } = await admin.from("payments").update({
        status: paymentStatus, updated_at: new Date().toISOString(),
      }).eq("id", refund.payment_id);
      if (paymentStatusError) throw paymentStatusError;
      if (paymentStatus === "refunded") {
        const { error: orderStatusError } = await admin.from("orders").update({
          status: "refunded", updated_at: new Date().toISOString(),
        }).eq("id", refund.order_id).neq("status", "refunded");
        if (orderStatusError) throw orderStatusError;
      }
    }
    await admin.from("support_messages").insert({
      ticket_id: refund.ticket_id, sender_type: "system",
      body: nextStatus === "succeeded" ? "WashMate issued the approved refund. Stripe confirmed it succeeded." : "WashMate submitted the approved refund to Stripe. It is processing and has not yet been confirmed complete.",
      metadata: { refund_request_id: refund.id, stripe_refund_id: stripeRefund.id },
    });
    return NextResponse.json({ success: true, stripeRefundId: stripeRefund.id, status: nextStatus });
  } catch (caught) {
    await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", refund.id);
    console.error("WashMate approved refund issue failed", caught);
    return NextResponse.json({ error: "Stripe could not process the approved refund. Staff should review the Stripe Dashboard before retrying." }, { status: 502 });
  }
}
