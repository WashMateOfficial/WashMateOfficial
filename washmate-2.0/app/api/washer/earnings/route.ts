import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { supabase, user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "provider") return NextResponse.json({ error: "Washer access required." }, { status: 403 });

  const admin = createAdminClient();
  const { data: orders, error: orderError } = await admin.from("orders")
    .select("id,order_number,status,subtotal_cents,distance_fee_cents,commission_cents,washer_share_cents,created_at")
    .eq("provider_id", user.id).order("created_at", { ascending: false }).limit(50);
  if (orderError) return NextResponse.json({ error: "Washer earnings could not be loaded." }, { status: 500 });
  const ids = (orders ?? []).map((order) => order.id);
  if (!ids.length) return NextResponse.json({ orders: [] });
  const { data: payments, error: paymentError } = await admin.from("payments")
    .select("order_id,status,square_processing_fee_cents,square_seller_proceeds_cents,square_payment_id")
    .in("order_id", ids);
  if (paymentError) return NextResponse.json({ error: "Washer payment details could not be loaded." }, { status: 500 });
  const paymentByOrder = new Map((payments ?? []).map((payment) => [payment.order_id, payment]));
  return NextResponse.json({
    orders: (orders ?? []).map((order) => {
      const payment = paymentByOrder.get(order.id);
      const grossWasherShareCents = Number(order.washer_share_cents) + Number(order.distance_fee_cents);
      return {
        orderId: order.id,
        orderNumber: order.order_number,
        status: order.status,
        createdAt: order.created_at,
        serviceShareCents: order.washer_share_cents,
        distanceFeeCents: order.distance_fee_cents,
        grossWasherShareCents,
        processingFeeCents: payment?.square_processing_fee_cents ?? null,
        sellerProceedsCents: payment?.square_seller_proceeds_cents ?? null,
        paymentStatus: payment?.status ?? "pending",
        paid: payment?.status === "succeeded" || payment?.status === "refunded",
      };
    }),
  });
}
