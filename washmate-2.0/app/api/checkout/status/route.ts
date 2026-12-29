import { NextResponse } from "next/server";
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
      const { data: tokenRow, error: tokenError } = await admin.from("payment_checkout_sessions")
        .select("order_id,customer_id,expires_at").eq("token_hash", tokenHash).maybeSingle();
      if (tokenError || !tokenRow || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: "Checkout status link expired." }, { status: 410 });
      }
      if (orderId && orderId !== tokenRow.order_id) return NextResponse.json({ error: "Order reference does not match this checkout link." }, { status: 403 });
      const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: hold, error: holdError }] = await Promise.all([
        admin.from("orders").select("id,order_number,status,total_cents,requested_pickup_window_start,requested_pickup_window_end")
          .eq("id", tokenRow.order_id).eq("customer_id", tokenRow.customer_id).maybeSingle(),
        admin.from("payments").select("status,stripe_payment_intent_id,amount_cents,tip_cents")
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
        totalCents: payment?.status === "succeeded" ? payment.amount_cents : order.total_cents,
        confirmed: payment?.status === "succeeded" && order.status === "pickup_scheduled" && hold?.status === "confirmed",
        manualReview: ["refunded", "partially_refunded"].includes(payment?.status ?? "") || (payment?.status === "succeeded" && ["cancelled", "refunded"].includes(order.status)),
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
        admin.from("payments").select("status,stripe_payment_intent_id,amount_cents,tip_cents").eq("order_id", orderId).eq("customer_id", user.id).maybeSingle(),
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
        totalCents: payment?.status === "succeeded" ? payment.amount_cents : order.total_cents,
        confirmed: payment?.status === "succeeded" && order.status === "pickup_scheduled" && hold?.status === "confirmed",
        manualReview: ["refunded", "partially_refunded"].includes(payment?.status ?? "") || (payment?.status === "succeeded" && ["cancelled", "refunded"].includes(order.status)),
      });
    }

    return NextResponse.json({ error: "Order reference is required." }, { status: 400 });
  } catch (error) {
    console.error("WashMate checkout status lookup failed", error);
    return NextResponse.json({ error: "We could not retrieve your payment status." }, { status: 500 });
  }
}
