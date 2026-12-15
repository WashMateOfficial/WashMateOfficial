import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createHash } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const orderId = url.searchParams.get("order_id");
    const checkoutToken = url.searchParams.get("checkout_token");
    const admin = createAdminClient();
    if (checkoutToken) {
      if (!/^[0-9a-f]{64}$/i.test(checkoutToken)) return NextResponse.json({ error: "Invalid checkout status link." }, { status: 400 });
      const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
      const { data: tokenRow, error: tokenError } = await admin.from("square_checkout_sessions")
        .select("order_id,customer_id,expires_at").eq("token_hash", tokenHash).maybeSingle();
      if (tokenError || !tokenRow || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: "Checkout status link expired." }, { status: 410 });
      }
      if (orderId && orderId !== tokenRow.order_id) return NextResponse.json({ error: "Order reference does not match this checkout link." }, { status: 403 });
      const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: hold, error: holdError }] = await Promise.all([
        admin.from("orders").select("id,order_number,status,total_cents,requested_pickup_window_start,requested_pickup_window_end")
          .eq("id", tokenRow.order_id).eq("customer_id", tokenRow.customer_id).maybeSingle(),
        admin.from("payments").select("status,square_payment_id,amount_cents")
          .eq("order_id", tokenRow.order_id).eq("customer_id", tokenRow.customer_id).maybeSingle(),
        admin.from("pickup_window_holds").select("status")
          .eq("order_id", tokenRow.order_id).eq("customer_id", tokenRow.customer_id).maybeSingle(),
      ]);
      if (orderError || paymentError || holdError || !order) throw orderError ?? paymentError ?? holdError ?? new Error("Order not found.");
      return NextResponse.json({
        paymentStatus: payment?.status === "succeeded" ? "paid" : payment?.status ?? "unknown",
        orderStatus: order.status,
        orderNumber: order.order_number,
        pickupWindowStart: order.requested_pickup_window_start,
        pickupWindowEnd: order.requested_pickup_window_end,
        pickupWindowStatus: hold?.status ?? null,
        totalCents: order.total_cents,
        confirmed: payment?.status === "succeeded" && order.status === "placed" && hold?.status === "confirmed",
        manualReview: false,
      });
    }

    const { supabase, user } = await createRequestClient(request);
    if (!user) return NextResponse.json({ error: "Please sign in to view this payment." }, { status: 401 });
    if (orderId) {
      const { data: order, error: orderError } = await supabase.from("orders")
        .select("id,order_number,status,total_cents,requested_pickup_window_start,requested_pickup_window_end")
        .eq("id", orderId).eq("customer_id", user.id).maybeSingle();
      if (orderError || !order) return NextResponse.json({ error: "This order could not be found." }, { status: 404 });
      const [{ data: payment, error: paymentError }, { data: hold, error: holdError }] = await Promise.all([
        admin.from("payments").select("status,square_payment_id,amount_cents").eq("order_id", orderId).eq("customer_id", user.id).maybeSingle(),
        admin.from("pickup_window_holds").select("status").eq("order_id", orderId).eq("customer_id", user.id).maybeSingle(),
      ]);
      if (paymentError || holdError) throw paymentError ?? holdError;
      return NextResponse.json({
        paymentStatus: payment?.status === "succeeded" ? "paid" : payment?.status ?? "unknown",
        orderStatus: order.status,
        orderNumber: order.order_number,
        pickupWindowStart: order.requested_pickup_window_start,
        pickupWindowEnd: order.requested_pickup_window_end,
        pickupWindowStatus: hold?.status ?? null,
        totalCents: order.total_cents,
        confirmed: payment?.status === "succeeded" && order.status === "placed" && hold?.status === "confirmed",
        manualReview: false,
      });
    }

    const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
    const stripeMode = secretKey?.startsWith("sk_live_") ? "live" : secretKey?.startsWith("sk_test_") ? "test" : null;
    if (!secretKey || !stripeMode) return NextResponse.json({ error: "Payment status is not configured." }, { status: 503 });
    const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
    if (isPreviewHost && stripeMode !== "test") return NextResponse.json({ error: "The WashMate preview only supports test-mode payment status." }, { status: 503 });
    const sessionId = new URL(request.url).searchParams.get("session_id");
    const expectedSessionPrefix = stripeMode === "live" ? "cs_live_" : "cs_test_";
    if (!sessionId || !sessionId.startsWith(expectedSessionPrefix)) return NextResponse.json({ error: "Invalid checkout session." }, { status: 400 });
    const stripe = new Stripe(secretKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata?.customer_id !== user.id || !session.metadata?.order_id) {
      return NextResponse.json({ error: "This checkout session does not belong to your account." }, { status: 403 });
    }
    const { data: order, error: orderError } = await supabase.from("orders")
      .select("order_number,status,total_cents,tax_cents,requested_pickup_window_start,requested_pickup_window_end")
      .eq("id", session.metadata.order_id)
      .eq("customer_id", user.id)
      .maybeSingle();
    if (orderError) throw orderError;
    let pickupWindowStatus: string | null = null;
    if (order) {
      const admin = createAdminClient();
      const { data: hold, error: holdError } = await admin.from("pickup_window_holds")
        .select("status").eq("order_id", session.metadata.order_id).eq("customer_id", user.id).maybeSingle();
      if (holdError) throw holdError;
      pickupWindowStatus = hold?.status ?? null;
    }
    return NextResponse.json({
      paymentStatus: session.payment_status,
      orderStatus: order?.status ?? "awaiting_record",
      orderNumber: order?.order_number ?? session.metadata.order_number ?? null,
      pickupWindowStart: order?.requested_pickup_window_start ?? null,
      pickupWindowEnd: order?.requested_pickup_window_end ?? null,
      pickupWindowStatus,
      totalCents: order?.total_cents ?? session.amount_total ?? null,
      taxCents: order?.tax_cents ?? session.total_details?.amount_tax ?? 0,
      confirmed: session.payment_status === "paid" && order?.status === "placed" && pickupWindowStatus !== "manual_review",
      manualReview: pickupWindowStatus === "manual_review",
    });
  } catch (error) {
    console.error("WashMate checkout status lookup failed", error);
    return NextResponse.json({ error: "We could not retrieve your payment status." }, { status: 500 });
  }
}
