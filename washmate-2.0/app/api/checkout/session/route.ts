import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { user, error: authError } = await createRequestClient(request);
  if (authError || !user) {
    return NextResponse.json({ error: "Sign in to complete your WashMate payment." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const orderId = typeof body?.orderId === "string" ? body.orderId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    return NextResponse.json({ error: "Choose a valid WashMate order." }, { status: 400 });
  }

  const stripeEnvironment = process.env.STRIPE_ENVIRONMENT?.trim().toLowerCase();
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (stripeEnvironment !== "sandbox" || !stripeSecretKey?.startsWith("sk_test_") ||
      !stripeWebhookSecret?.startsWith("whsec_")) {
    return NextResponse.json({ error: "Stripe sandbox checkout is not fully configured yet. Please try again later." }, { status: 503 });
  }

  const admin = createAdminClient();
  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    admin.from("orders").select("id,order_number,customer_id,provider_id,status,total_cents")
      .eq("id", orderId).eq("customer_id", user.id).maybeSingle(),
    admin.from("payments").select("id,status,provider_id,payment_provider,amount_cents,tip_cents")
      .eq("order_id", orderId).eq("customer_id", user.id).maybeSingle(),
  ]);

  if (orderError || paymentError) {
    return NextResponse.json({ error: "WashMate could not verify this order. Please try again." }, { status: 500 });
  }
  if (!order || order.status !== "pending_payment" || order.provider_id) {
    return NextResponse.json({ error: "This order is not awaiting customer payment. Only an unassigned order can enter checkout." }, { status: 409 });
  }
  if (!payment) {
    return NextResponse.json({ error: "No payment reservation is attached to this order. Contact WashMate support before attempting payment." }, { status: 409 });
  }
  if (payment.payment_provider !== "stripe") {
    return NextResponse.json({ error: "This payment reservation is not configured for Stripe checkout. Contact WashMate support to review the order; do not submit another payment." }, { status: 409 });
  }
  if (payment.status !== "pending" || payment.provider_id !== null
    || payment.amount_cents !== order.total_cents + Number(payment.tip_cents ?? 0)) {
    return NextResponse.json({ error: "The secure Stripe payment reservation is not ready. Please contact WashMate support." }, { status: 409 });
  }

  // Align the secure checkout token and the selected pickup hold to the agreed 30-minute window.
  const holdNow = new Date().toISOString();
  const holdExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const { data: activeHold, error: holdError } = await admin.from("pickup_window_holds")
    .update({ expires_at: holdExpiry, updated_at: holdNow })
    .eq("order_id", orderId).eq("customer_id", user.id).eq("status", "held")
    .gt("expires_at", holdNow).select("order_id").maybeSingle();
  if (holdError || !activeHold) {
    return NextResponse.json({ error: "This pickup reservation has expired. Contact WashMate support before attempting payment." }, { status: 409 });
  }

  const checkoutToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const { error: expireError } = await admin.from("payment_checkout_sessions").update({
    expires_at: new Date().toISOString(),
  }).eq("order_id", orderId).is("used_at", null);
  if (expireError) {
    return NextResponse.json({ error: "WashMate could not refresh the secure checkout link." }, { status: 500 });
  }

  const { error: sessionError } = await admin.from("payment_checkout_sessions").upsert({
    token_hash: tokenHash,
    order_id: orderId,
    customer_id: user.id,
    expires_at: expiresAt,
    used_at: null,
  }, { onConflict: "order_id" });
  if (sessionError) {
    return NextResponse.json({ error: "WashMate could not prepare secure checkout." }, { status: 500 });
  }

  // Return a same-origin relative path. Absolute URLs built from request.url can
  // reflect an internal proxy host on staging, which the browser correctly rejects.
  const checkoutPath = new URLSearchParams({ token: checkoutToken });
  return NextResponse.json({
    checkoutUrl: `/checkout/stripe?${checkoutPath.toString()}`,
    expiresAt,
    orderNumber: order.order_number,
  }, { headers: { "Cache-Control": "no-store" } });
}
