import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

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
    admin.from("orders").select("id,order_number,customer_id,provider_id,status,total_cents,subtotal_cents,commission_cents,commission_rate_bps,booking_details,pickup_address")
      .eq("id", session.order_id).eq("customer_id", session.customer_id).maybeSingle(),
    admin.from("payments").select("id,status,provider_id,payment_provider")
      .eq("order_id", session.order_id).eq("customer_id", session.customer_id).maybeSingle(),
  ]);
  if (orderError || paymentError || !order || !payment || order.status !== "pending_payment" || !order.provider_id || payment.status !== "pending" || payment.payment_provider !== "square" || payment.provider_id !== order.provider_id) {
    return NextResponse.json({ error: "This booking is no longer ready for payment. Please contact WashMate." }, { status: 409 });
  }
  const { data: seller, error: sellerError } = await admin.from("square_seller_connections")
    .select("location_id,connection_status").eq("provider_id", order.provider_id).maybeSingle();
  if (sellerError || !seller || seller.connection_status !== "active") {
    return NextResponse.json({ error: "The assigned washer's Square connection needs attention. Please contact WashMate." }, { status: 409 });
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
    commissionCents: order.commission_cents,
    commissionRateBps: order.commission_rate_bps,
    squareApplicationId: process.env.SQUARE_APPLICATION_ID ?? "",
    squareLocationId: seller.location_id,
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
