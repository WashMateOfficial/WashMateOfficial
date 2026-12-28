import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWashMateEmail } from "@/lib/resend";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { supabase, user, error: authError } = await createRequestClient(request);
  if (authError || !user || !supabase) return NextResponse.json({ error: "Sign in to claim this order." }, { status: 401 });

  if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
    return NextResponse.json({ error: "Washer claims are paused until Stripe Connect payouts are enabled." }, { status: 503 });
  }

  const db = createAdminClient();
  const { data: connected, error: connectedError } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
  if (connectedError) return NextResponse.json({ error: "Your Stripe payout status could not be verified." }, { status: 503 });
  if (!connected?.stripe_account_id) {
    return NextResponse.json({ error: "Complete Stripe payout onboarding before claiming customer orders." }, { status: 403 });
  }
  try {
    const stripeAccount = await stripeRequest<{
      id: string;
      configuration?: {
        recipient?: {
          capabilities?: {
            stripe_balance?: {
              stripe_transfers?: { status?: string };
            };
          };
        };
      };
    }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient`, {
      apiVersion: STRIPE_V2_API_VERSION,
    });
    const transfersStatus = stripeAccount.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "pending";
    if (transfersStatus !== "active") {
      return NextResponse.json({ error: "Stripe has not enabled transfers for your washer account yet. Finish any outstanding onboarding steps before claiming orders." }, { status: 403 });
    }
    const { error: syncError } = await db.from("stripe_connected_accounts").update({
      account_status: "active",
      transfers_status: "active",
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("provider_id", user.id);
    if (syncError) return NextResponse.json({ error: "Your Stripe payout status could not be saved." }, { status: 503 });
  } catch (caught) {
    return NextResponse.json({ error: caught instanceof Error ? caught.message : "Your Stripe payout status could not be verified." }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const orderId = typeof body?.orderId === "string" ? body.orderId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    return NextResponse.json({ error: "Choose a valid order." }, { status: 400 });
  }

  const { data: claimRows, error: claimError } = await supabase.rpc("wm_claim_broadcast_order", { p_order_id: orderId });
  if (claimError) {
    const conflict = /already been claimed|no longer available/i.test(claimError.message);
    return NextResponse.json({ error: claimError.message }, { status: conflict ? 409 : 403 });
  }
  const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
  if (!claim?.order_id || claim.washer_id !== user.id) {
    return NextResponse.json({ error: "The order claim could not be confirmed." }, { status: 409 });
  }

  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    db.from("orders").select("id,order_number,customer_id,booking_details").eq("id", orderId).eq("provider_id", user.id).maybeSingle(),
    db.from("payments").select("id,status,provider_id,payment_provider").eq("order_id", orderId).maybeSingle(),
  ]);
  if (orderError || paymentError) return NextResponse.json({ error: "The washer assignment was saved, but checkout preparation needs administrator review." }, { status: 500 });
  if (!order || !payment || payment.status !== "pending" || payment.provider_id !== user.id || payment.payment_provider !== "stripe") {
    return NextResponse.json({ ok: true, assigned: true, checkoutReady: false, message: "You claimed this order. WashMate support must prepare customer checkout before work begins." });
  }

  // Keep the pickup reservation alive long enough for the customer to open
  // the email link and finish Stripe's 35-minute hosted Checkout session.
  const claimNow = new Date().toISOString();
  const claimHoldExpiry = new Date(Date.now() + 40 * 60 * 1000).toISOString();
  const { data: renewedHold, error: renewHoldError } = await db.from("pickup_window_holds")
    .update({ expires_at: claimHoldExpiry, updated_at: claimNow })
    .eq("order_id", orderId).eq("status", "held").gt("expires_at", claimNow)
    .select("order_id").maybeSingle();
  if (renewHoldError || !renewedHold) {
    return NextResponse.json({ ok: true, assigned: true, checkoutReady: false, message: "You claimed this order, but the pickup reservation needs administrator review before customer checkout." });
  }

  const checkoutToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
  const expiresAt = new Date(Date.now() + 35 * 60 * 1000).toISOString();
  const { error: expireError } = await db.from("payment_checkout_sessions").update({ expires_at: new Date().toISOString() })
    .eq("order_id", orderId).is("used_at", null);
  if (expireError) return NextResponse.json({ ok: true, assigned: true, checkoutReady: false, message: "You claimed this order. Checkout preparation needs administrator review." });
  const { error: tokenError } = await db.from("payment_checkout_sessions").upsert({
    token_hash: tokenHash, order_id: orderId, customer_id: order.customer_id, expires_at: expiresAt, used_at: null,
  }, { onConflict: "order_id" });
  if (tokenError) {
    return NextResponse.json({ ok: true, assigned: true, checkoutReady: false, message: "You claimed this order. Checkout preparation needs administrator review." });
  }

  const baseUrl = new URL(request.url).origin;
  const checkoutUrl = new URL("/checkout/stripe", baseUrl);
  checkoutUrl.searchParams.set("token", checkoutToken);
  const booking = (order.booking_details ?? {}) as Record<string, unknown>;
  const contact = (booking.contact ?? {}) as Record<string, unknown>;
  const customerEmail = typeof contact.email === "string" ? contact.email : "";
  let customerNotified = false;

  if (customerEmail) {
    try {
      const emailResult = await sendWashMateEmail({
        to: customerEmail,
        subject: `Washer assigned to WashMate order #${order.order_number}`,
        text: `A WashMate washer has accepted your order. Open your secure Stripe checkout link within 30 minutes. Once opened, the Stripe checkout session remains available for up to 35 minutes: ${checkoutUrl.toString()}\n\nYou have not been charged until you complete checkout.`,
        html: `<h2>Your WashMate washer is assigned</h2><p>Open your secure Stripe checkout link within 30 minutes. Once opened, the Stripe checkout session remains available for up to 35 minutes.</p><p><a href="${checkoutUrl.toString()}">Continue to secure checkout</a></p><p>You have not been charged until checkout is completed.</p>`,
        idempotencyKey: `customer-checkout-ready/${orderId}`,
      });
      customerNotified = emailResult.ok;
      if (!emailResult.ok) {
        console.error("WashMate customer checkout email failed:", emailResult.error);
      }
    } catch (err) {
      console.error("WashMate customer checkout email failed:", err);
    }
  }

  return NextResponse.json({
    ok: true, assigned: true, checkoutReady: true,
    orderNumber: order.order_number,
    checkoutExpiresAt: expiresAt,
    customerNotified,
    message: customerNotified
      ? "You won the order. The customer has been sent a secure Stripe checkout link."
      : "You won the order. Checkout is prepared, but customer email delivery needs administrator follow-up.",
  });
}
