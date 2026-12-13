import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { user } = await createRequestClient(request);
    if (!user) return NextResponse.json({ error: "Please sign in to view this payment." }, { status: 401 });

    const orderId = new URL(request.url).searchParams.get("order_id");
    if (!orderId || !/^[0-9a-f-]{36}$/i.test(orderId)) {
      return NextResponse.json({ error: "Invalid WashMate order reference." }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: order, error: orderError } = await admin.from("orders")
      .select("id,order_number,status,total_cents,tax_cents")
      .eq("id", orderId)
      .eq("customer_id", user.id)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: "This order was not found in your account." }, { status: 404 });

    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("status,amount_cents,square_payment_id,square_order_id,payment_provider")
      .eq("order_id", order.id)
      .eq("customer_id", user.id)
      .maybeSingle();
    if (paymentError) throw paymentError;

    const confirmed = payment?.payment_provider === "square" &&
      payment.status === "succeeded" &&
      order.status === "placed" &&
      Boolean(payment.square_payment_id);

    return NextResponse.json({
      paymentStatus: payment?.status ?? "pending",
      orderStatus: order.status,
      orderNumber: order.order_number,
      totalCents: order.total_cents ?? payment?.amount_cents ?? null,
      taxCents: order.tax_cents ?? 0,
      confirmed,
    });
  } catch (error) {
    console.error("WashMate Square checkout status lookup failed", error);
    return NextResponse.json({ error: "We could not retrieve your payment status." }, { status: 500 });
  }
}
