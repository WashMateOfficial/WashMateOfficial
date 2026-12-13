import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { supabase, user } = await createRequestClient(request);
    if (!user) return NextResponse.json({ error: "Please sign in to view this payment." }, { status: 401 });

    const params = new URL(request.url).searchParams;
    const paymentId = params.get("payment_id");
    if (paymentId) {
      const admin = createAdminClient();
      const { data: payment, error: paymentError } = await admin.from("payments")
        .select("id,order_id,customer_id,status,amount_cents,tax_cents,payment_provider,square_order_id,square_payment_id")
        .eq("id", paymentId).eq("customer_id", user.id).eq("payment_provider", "square").maybeSingle();
      if (paymentError) throw paymentError;
      if (!payment) return NextResponse.json({ error: "This WashMate payment could not be found for your account." }, { status: 404 });

      const { data: order, error: orderError } = await supabase.from("orders")
        .select("order_number,status,total_cents,tax_cents,requested_pickup_window_start,requested_pickup_window_end,booking_details")
        .eq("id", payment.order_id).eq("customer_id", user.id).maybeSingle();
      if (orderError) throw orderError;

      const { data: hold, error: holdError } = await admin.from("pickup_window_holds")
        .select("status").eq("order_id", payment.order_id).eq("customer_id", user.id).maybeSingle();
      if (holdError) throw holdError;
      const pickupWindowStatus = hold?.status ?? null;
      const paid = payment.status === "succeeded";
      const awaitingPickupScheduling = paid && order?.status === "pending_payment" && !order?.requested_pickup_window_start;
      const manualReview = pickupWindowStatus === "manual_review";
      const confirmed = paid && !manualReview && (awaitingPickupScheduling || order?.status === "placed");
      return NextResponse.json({
        paymentProvider: "square",
        paymentStatus: paid ? "paid" : payment.status,
        orderStatus: awaitingPickupScheduling ? "awaiting_pickup_scheduling" : order?.status ?? "awaiting_record",
        orderNumber: order?.order_number ?? null,
        pickupWindowStart: order?.requested_pickup_window_start ?? null,
        pickupWindowEnd: order?.requested_pickup_window_end ?? null,
        pickupWindowStatus,
        totalCents: order?.total_cents ?? payment.amount_cents ?? null,
        taxCents: order?.tax_cents ?? payment.tax_cents ?? 0,
        confirmed,
        manualReview,
        backupPickupOption: (order?.booking_details as Record<string, unknown> | null)?.backupPickupOption ?? null,
      });
    }

    // Compatibility for customers returning from older Stripe Checkout sessions.
    const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
    const stripeMode = secretKey?.startsWith("sk_live_") ? "live" : secretKey?.startsWith("sk_test_") ? "test" : null;
    if (!secretKey || !stripeMode) return NextResponse.json({ error: "Payment status is not configured." }, { status: 503 });
    const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
    if (isPreviewHost && stripeMode !== "test") return NextResponse.json({ error: "The WashMate preview only supports test-mode payment status." }, { status: 503 });
    const sessionId = params.get("session_id");
    const expectedSessionPrefix = stripeMode === "live" ? "cs_live_" : "cs_test_";
    if (!sessionId || !sessionId.startsWith(expectedSessionPrefix)) return NextResponse.json({ error: "Invalid checkout session." }, { status: 400 });
    const stripe = new Stripe(secretKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata?.customer_id !== user.id || !session.metadata?.order_id) {
      return NextResponse.json({ error: "This checkout session does not belong to your account." }, { status: 403 });
    }
    const { data: order, error: orderError } = await supabase.from("orders")
      .select("order_number,status,total_cents,tax_cents,requested_pickup_window_start,requested_pickup_window_end,booking_details")
      .eq("id", session.metadata.order_id).eq("customer_id", user.id).maybeSingle();
    if (orderError) throw orderError;
    let pickupWindowStatus: string | null = null;
    let savedPaymentStatus: string | null = null;
    if (order) {
      const admin = createAdminClient();
      const { data: hold, error: holdError } = await admin.from("pickup_window_holds")
        .select("status").eq("order_id", session.metadata.order_id).eq("customer_id", user.id).maybeSingle();
      if (holdError) throw holdError;
      pickupWindowStatus = hold?.status ?? null;
      if (session.metadata.payment_id) {
        const { data: payment, error: paymentError } = await admin.from("payments")
          .select("status").eq("id", session.metadata.payment_id).eq("order_id", session.metadata.order_id)
          .eq("customer_id", user.id).maybeSingle();
        if (paymentError) throw paymentError;
        savedPaymentStatus = payment?.status ?? null;
      }
    }
    const awaitingPickupScheduling = session.payment_status === "paid" && savedPaymentStatus === "succeeded"
      && order?.status === "pending_payment" && !order?.requested_pickup_window_start;
    const effectiveOrderStatus = awaitingPickupScheduling ? "awaiting_pickup_scheduling" : order?.status ?? "awaiting_record";
    return NextResponse.json({
      paymentStatus: session.payment_status,
      orderStatus: effectiveOrderStatus,
      orderNumber: order?.order_number ?? session.metadata.order_number ?? null,
      pickupWindowStart: order?.requested_pickup_window_start ?? null,
      pickupWindowEnd: order?.requested_pickup_window_end ?? null,
      pickupWindowStatus,
      totalCents: order?.total_cents ?? session.amount_total ?? null,
      taxCents: order?.tax_cents ?? session.total_details?.amount_tax ?? 0,
      confirmed: session.payment_status === "paid" && (awaitingPickupScheduling || (order?.status === "placed" && pickupWindowStatus !== "manual_review")),
      manualReview: pickupWindowStatus === "manual_review",
      backupPickupOption: (order?.booking_details as Record<string, unknown> | null)?.backupPickupOption ?? null,
    });
  } catch (error) {
    console.error("WashMate checkout status lookup failed", error);
    return NextResponse.json({ error: "We could not retrieve your payment status." }, { status: 500 });
  }
}
