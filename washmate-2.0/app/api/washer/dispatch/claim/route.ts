import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWashMateEmail } from "@/lib/resend";
import { getSquarePlatformAccessToken } from "@/lib/payments/square";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { supabase, user, error: authError } = await createRequestClient(request);
  if (authError || !user || !supabase) return NextResponse.json({ error: "Sign in to claim this order." }, { status: 401 });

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

  const db = createAdminClient();
  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    db.from("orders").select("id,order_number,customer_id,booking_details").eq("id", orderId).eq("provider_id", user.id).maybeSingle(),
    db.from("payments").select("id,status,provider_id,payment_provider").eq("order_id", orderId).maybeSingle(),
  ]);
  if (orderError || paymentError) return NextResponse.json({ error: "The washer assignment was saved, but checkout preparation needs administrator review." }, { status: 500 });
  if (!order || !payment || payment.status !== "pending" || payment.provider_id !== user.id || payment.payment_provider !== "square") {
    return NextResponse.json({ ok: true, assigned: true, checkoutReady: false, message: "You claimed this order. WashMate support must prepare customer checkout before work begins." });
  }

  const squareEnvironment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  if (squareEnvironment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") {
    return NextResponse.json({
      ok: true, assigned: true, checkoutReady: false,
      message: "You claimed this order. WashMate live checkout is not enabled yet; support will prepare the customer payment link.",
    });
  }
  if (squareEnvironment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED !== "true") {
    return NextResponse.json({
      ok: true, assigned: true, checkoutReady: false,
      message: "You claimed this order. WashMate checkout is waiting for tax configuration verification; support will prepare the customer payment link.",
    });
  }
  try {
    await getSquarePlatformAccessToken();
  } catch {
    return NextResponse.json({
      ok: true, assigned: true, checkoutReady: false,
      message: "You claimed this order, but WashMate's company Square checkout is not configured yet. The customer can retry checkout from their WashMate account once it is configured. Do not begin work until payment is confirmed.",
    });
  }

  const checkoutToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  await db.from("square_checkout_sessions").update({ expires_at: new Date().toISOString() })
    .eq("order_id", orderId).is("used_at", null);
  const { error: tokenError } = await db.from("square_checkout_sessions").upsert({
    token_hash: tokenHash, order_id: orderId, customer_id: order.customer_id, expires_at: expiresAt, used_at: null,
  }, { onConflict: "order_id" });
  if (tokenError) {
    return NextResponse.json({ ok: true, assigned: true, checkoutReady: false, message: "You claimed this order. Checkout preparation needs administrator review." });
  }

  const baseUrl = new URL(request.url).origin;
  const checkoutUrl = new URL("/checkout/square", baseUrl);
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
        text: `A WashMate washer has accepted your order. Complete secure Square checkout within 30 minutes: ${checkoutUrl.toString()}\n\nYou have not been charged until you complete checkout.`,
        html: `<h2>Your WashMate washer is assigned</h2><p>Complete your secure Square checkout within 30 minutes to confirm the order.</p><p><a href="${checkoutUrl.toString()}">Continue to secure checkout</a></p><p>You have not been charged until checkout is completed.</p>`,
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
    checkoutUrl: checkoutUrl.toString(),
    checkoutExpiresAt: expiresAt,
    customerNotified,
    message: customerNotified
      ? "You won the order. The customer has been sent a secure Square checkout link."
      : "You won the order. Checkout is prepared, but customer email delivery needs administrator follow-up.",
  });
}
