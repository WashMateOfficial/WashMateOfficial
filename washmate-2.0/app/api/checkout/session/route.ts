import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSquarePlatformAccessToken } from "@/lib/payments/square";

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

  const admin = createAdminClient();
  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    admin.from("orders").select("id,order_number,customer_id,provider_id,status,total_cents")
      .eq("id", orderId).eq("customer_id", user.id).maybeSingle(),
    admin.from("payments").select("id,status,provider_id,payment_provider,amount_cents")
      .eq("order_id", orderId).eq("customer_id", user.id).maybeSingle(),
  ]);

  if (orderError || paymentError) {
    return NextResponse.json({ error: "WashMate could not verify this order. Please try again." }, { status: 500 });
  }
  if (!order || order.status !== "pending_payment" || !order.provider_id) {
    return NextResponse.json({ error: "This order is not yet assigned and ready for customer payment." }, { status: 409 });
  }
  if (!payment || payment.status !== "pending" || payment.provider_id !== order.provider_id
    || payment.payment_provider !== "square" || payment.amount_cents !== order.total_cents) {
    return NextResponse.json({ error: "The secure payment reservation is not ready. Please contact WashMate support." }, { status: 409 });
  }

  const squareEnvironment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  if (squareEnvironment !== "sandbox" && squareEnvironment !== "production") {
    return NextResponse.json({ error: "WashMate checkout is not configured yet. Please contact WashMate support." }, { status: 503 });
  }
  if (squareEnvironment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") {
    return NextResponse.json({ error: "WashMate is not accepting live payments yet." }, { status: 503 });
  }
  if (squareEnvironment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED !== "true") {
    return NextResponse.json({ error: "WashMate checkout is waiting for tax configuration verification." }, { status: 503 });
  }

  try {
    await getSquarePlatformAccessToken();
  } catch {
    return NextResponse.json({
      error: "WashMate's secure Square merchant account is not configured yet. Please try again later or contact WashMate support.",
    }, { status: 503 });
  }

  const checkoutToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const { error: expireError } = await admin.from("square_checkout_sessions").update({
    expires_at: new Date().toISOString(),
  }).eq("order_id", orderId).is("used_at", null);
  if (expireError) {
    return NextResponse.json({ error: "WashMate could not refresh the secure checkout link." }, { status: 500 });
  }

  const { error: sessionError } = await admin.from("square_checkout_sessions").upsert({
    token_hash: tokenHash,
    order_id: orderId,
    customer_id: user.id,
    expires_at: expiresAt,
    used_at: null,
  }, { onConflict: "order_id" });
  if (sessionError) {
    return NextResponse.json({ error: "WashMate could not prepare secure checkout." }, { status: 500 });
  }

  const checkoutUrl = new URL("/checkout/square", new URL(request.url).origin);
  checkoutUrl.searchParams.set("token", checkoutToken);
  return NextResponse.json({
    checkoutUrl: checkoutUrl.toString(),
    expiresAt,
    orderNumber: order.order_number,
  });
}
