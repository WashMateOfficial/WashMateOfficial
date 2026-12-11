import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Please sign in to view this payment." }, { status: 401 });

    const orderId = new URL(request.url).searchParams.get("order_id");
    if (!orderId || !/^[0-9a-f-]{36}$/i.test(orderId)) {
      return NextResponse.json({ error: "Invalid checkout order." }, { status: 400 });
    }
    const { data: order, error } = await supabase.from("orders")
      .select("id,order_number,status,total_cents,tax_cents")
      .eq("id", orderId).eq("customer_id", user.id).maybeSingle();
    if (error) throw error;
    if (!order) return NextResponse.json({ error: "This order does not belong to your account." }, { status: 404 });

    return NextResponse.json({
      paymentStatus: order.status === "placed" ? "COMPLETED" : order.status === "pending_payment" ? "PENDING" : order.status.toUpperCase(),
      orderStatus: order.status,
      orderNumber: order.order_number,
      totalCents: order.total_cents,
      taxCents: order.tax_cents ?? 0,
      confirmed: order.status === "placed",
    });
  } catch (error) {
    console.error("WashMate Square checkout status lookup failed", error);
    return NextResponse.json({ error: "We could not retrieve your payment status." }, { status: 500 });
  }
}
