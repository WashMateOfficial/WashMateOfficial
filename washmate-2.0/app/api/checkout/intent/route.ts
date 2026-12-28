import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSquarePlatformAccessToken } from "@/lib/payments/square";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!/^[0-9a-f]{64}$/i.test(token)) return NextResponse.json({ error: "This secure checkout link is invalid." }, { status: 400 });
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const admin = createAdminClient();
  const { data: session, error: sessionError } = await admin.from("square_checkout_sessions")
    .select("order_id,customer_id,expires_at,used_at")
    .eq("token_hash", tokenHash).maybeSingle();
  if (sessionError || !session || session.used_at || new Date(session.expires_at).getTime() <= Date.now()) {
    return NextResponse.json({ error: "This secure checkout link has expired or was already used. Please return to WashMate and start again." }, { status: 410 });
  }

  const [{ data: order, error: orderError }, { data: payment, error: paymentError }] = await Promise.all([
    admin.from("orders").select("id,order_number,customer_id,provider_id,status,total_cents,subtotal_cents,booking_details,pickup_address")
      .eq("id", session.order_id).eq("customer_id", session.customer_id).maybeSingle(),
    admin.from("payments").select("id,status,provider_id,payment_provider")
      .eq("order_id", session.order_id).eq("customer_id", session.customer_id).maybeSingle(),
  ]);
  if (orderError || paymentError || !order || !payment || order.status !== "pending_payment" || !order.provider_id || payment.status !== "pending" || payment.payment_provider !== "square" || payment.provider_id !== order.provider_id) {
    return NextResponse.json({ error: "This booking is no longer ready for payment. Please contact WashMate." }, { status: 409 });
  }
  const squareEnvironment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  if (squareEnvironment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") {
    return NextResponse.json({ error: "WashMate is not accepting live payments yet." }, { status: 503 });
  }
  if (squareEnvironment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED !== "true") {
    return NextResponse.json({ error: "WashMate checkout is waiting for tax configuration verification." }, { status: 503 });
  }

  let platformSquare: Awaited<ReturnType<typeof getSquarePlatformAccessToken>>;
  try {
    platformSquare = await getSquarePlatformAccessToken();
  } catch {
    return NextResponse.json({ error: "WashMate's secure Square checkout is not configured. Please contact WashMate." }, { status: 503 });
  }

  const squareApplicationId = process.env.SQUARE_APPLICATION_ID?.trim();
  if (!squareApplicationId) {
    return NextResponse.json({ error: "WashMate's Square application is not configured. Please contact WashMate." }, { status: 503 });
  }

  const details = (order.booking_details ?? {}) as { contact?: Record<string, unknown> };
  const contact = details.contact ?? {};
  const pickup = (order.pickup_address ?? {}) as Record<string, unknown>;
  return NextResponse.json({
    orderId: order.id,
    orderNumber: order.order_number,
    paymentId: payment.id,
    amountCents: order.total_cents,
    serviceSubtotalCents: order.subtotal_cents,
    squareApplicationId,
    squareLocationId: platformSquare.locationId,
    squareEnvironment: process.env.SQUARE_ENVIRONMENT === "production" ? "production" : "sandbox",
    billing: {
      firstName: String(contact.firstName ?? ""),
      lastName: String(contact.lastName ?? ""),
      email: String(contact.email ?? ""),
      phone: String(contact.phone ?? ""),
      address: String(pickup.address ?? ""),
      unit: String(pickup.unit ?? ""),
      city: String(pickup.city ?? ""),
      state: String(pickup.stateCode ?? pickup.state ?? ""),
      zip: String(pickup.zip ?? ""),
    },
  });
}
