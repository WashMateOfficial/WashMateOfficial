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
    .select("id,order_number,status,customer_id,subtotal_cents,distance_fee_cents,commission_cents,washer_share_cents,created_at")
    .eq("provider_id", user.id).order("created_at", { ascending: false }).limit(50);
  if (orderError) return NextResponse.json({ error: "Washer earnings could not be loaded." }, { status: 500 });
  const ids = (orders ?? []).map((order) => order.id);
  if (!ids.length) return NextResponse.json({ orders: [] });
  const customerIds = [...new Set((orders ?? []).map((order) => order.customer_id))];
  const [{ data: payments, error: paymentError }, { data: customers, error: customerError }] = await Promise.all([
    admin.from("payments").select("order_id,status,square_processing_fee_cents,square_seller_proceeds_cents,square_payment_id").in("order_id", ids),
    admin.from("profiles").select("id,full_name").in("id", customerIds),
  ]);
  if (paymentError || customerError) return NextResponse.json({ error: "Washer order history could not be loaded." }, { status: 500 });
  const paymentByOrder = new Map((payments ?? []).map((payment) => [payment.order_id, payment]));
  const customerById = new Map((customers ?? []).map((customer) => [customer.id, customer.full_name]));
  const customerLabel = (value: string | null) => {
    const parts = String(value ?? "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "Customer";
    return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
  };
  return NextResponse.json({
    orders: (orders ?? []).map((order) => {
      const payment = paymentByOrder.get(order.id);
      const grossWasherShareCents = Number(order.washer_share_cents);
      const distanceFeeCents = Number(order.distance_fee_cents);
      const serviceShareCents = Math.max(0, grossWasherShareCents - distanceFeeCents);
      return {
        orderId: order.id,
        orderNumber: order.order_number,
        customerLabel: customerLabel(customerById.get(order.customer_id) ?? null),
        status: order.status,
        createdAt: order.created_at,
        serviceShareCents,
        distanceFeeCents,
        grossWasherShareCents,
        processingFeeCents: payment?.square_processing_fee_cents ?? null,
        sellerProceedsCents: payment?.square_seller_proceeds_cents ?? null,
        paymentStatus: payment?.status ?? "pending",
        paid: payment?.status === "succeeded" || payment?.status === "refunded",
      };
    }),
  });
}
