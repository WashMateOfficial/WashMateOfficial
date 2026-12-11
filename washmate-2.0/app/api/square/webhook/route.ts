import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { squareRequest } from "@/lib/square";

export const runtime = "nodejs";

type SquarePayment = {
  id: string;
  status?: string;
  order_id?: string;
  location_id?: string;
  amount_money?: { amount?: number; currency?: string };
};
type SquareOrder = {
  id: string;
  location_id?: string;
  reference_id?: string;
  total_money?: { amount?: number; currency?: string };
};

function validSignature(rawBody: string, signature: string, key: string, url: string) {
  const expected = createHmac("sha256", key).update(url + rawBody).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim();
  const notificationUrl = process.env.SQUARE_WEBHOOK_URL?.trim();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!signatureKey || !notificationUrl || !supabaseUrl || !serviceRoleKey) {
    return NextResponse.json({ error: "Square webhook is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-square-hmacsha256-signature") || "";
  if (!validSignature(rawBody, signature, signatureKey, notificationUrl)) {
    return NextResponse.json({ error: "Invalid Square webhook signature." }, { status: 401 });
  }

  let event: { event_id?: string; type?: string; data?: { object?: { payment?: { id?: string } } } };
  try { event = JSON.parse(rawBody); } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }
  if (!event.event_id || !event.type) return NextResponse.json({ error: "Missing Square event identity." }, { status: 400 });
  if (event.type !== "payment.updated") return NextResponse.json({ received: true, ignored: true });

  const paymentId = event.data?.object?.payment?.id;
  if (!paymentId) return NextResponse.json({ error: "Missing payment ID." }, { status: 400 });

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: eventInsertError } = await admin.from("square_webhook_events").insert({
    square_event_id: event.event_id,
    event_type: event.type,
    processing_status: "processing",
  });
  if (eventInsertError?.code === "23505") {
    const { data: existing } = await admin.from("square_webhook_events")
      .select("processing_status").eq("square_event_id", event.event_id).maybeSingle();
    if (existing?.processing_status === "processed") return NextResponse.json({ received: true, duplicate: true });
    await admin.from("square_webhook_events").update({ processing_status: "processing", error_message: null })
      .eq("square_event_id", event.event_id);
  } else if (eventInsertError) {
    return NextResponse.json({ error: "Could not record webhook event." }, { status: 500 });
  }

  try {
    const paymentResponse = await squareRequest<{ payment: SquarePayment }>(`/v2/payments/${encodeURIComponent(paymentId)}`);
    const payment = paymentResponse.payment;
    if (!payment?.order_id) throw new Error("Square payment has no linked order.");
    const orderResponse = await squareRequest<{ order: SquareOrder }>(`/v2/orders/${encodeURIComponent(payment.order_id)}`);
    const squareOrder = orderResponse.order;
    const { data: localPayment, error: paymentLookupError } = await admin.from("payments")
      .select("id,order_id,amount_cents,currency,status").eq("square_order_id", squareOrder.id).maybeSingle();
    if (paymentLookupError || !localPayment) throw new Error("Matching WashMate payment record was not found.");
    const { data: localOrder, error: orderLookupError } = await admin.from("orders")
      .select("id,status,total_cents,customer_id").eq("id", localPayment.order_id).maybeSingle();
    if (orderLookupError || !localOrder) throw new Error("Matching WashMate order was not found.");

    const paidAmount = payment.amount_money?.amount;
    const orderAmount = squareOrder.total_money?.amount;
    const config = squareConfigForWebhook();
    if (squareOrder.reference_id !== localOrder.id ||
        payment.location_id !== config.locationId ||
        squareOrder.location_id !== config.locationId ||
        payment.amount_money?.currency !== "USD" ||
        squareOrder.total_money?.currency !== "USD" ||
        orderAmount !== localOrder.total_cents ||
        paidAmount !== localOrder.total_cents) {
      throw new Error("Square payment details did not match the saved WashMate order.");
    }

    if (payment.status === "COMPLETED") {
      const now = new Date().toISOString();
      const { error: paymentUpdateError } = await admin.from("payments").update({
        status: "succeeded", square_payment_id: payment.id, updated_at: now,
      }).eq("id", localPayment.id);
      if (paymentUpdateError) throw paymentUpdateError;
      const { error: orderUpdateError } = await admin.from("orders").update({
        status: "placed", updated_at: now,
      }).eq("id", localOrder.id).eq("status", "pending_payment");
      if (orderUpdateError) throw orderUpdateError;
      await admin.from("order_events").insert({
        order_id: localOrder.id, event_type: "payment_succeeded",
        from_status: "pending_payment", to_status: "placed",
        message: "Square payment verified.",
        metadata: { payment_provider: "square", square_payment_id: payment.id },
      });
    } else if (payment.status === "FAILED" || payment.status === "CANCELED") {
      await admin.from("payments").update({
        status: payment.status === "FAILED" ? "failed" : "cancelled",
        square_payment_id: payment.id, updated_at: new Date().toISOString(),
      }).eq("id", localPayment.id);
    }

    const { error: doneError } = await admin.from("square_webhook_events").update({
      processing_status: "processed", processed_at: new Date().toISOString(), error_message: null,
    }).eq("square_event_id", event.event_id);
    if (doneError) throw doneError;
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("WashMate Square webhook processing failed", event.event_id, error);
    await admin.from("square_webhook_events").update({
      processing_status: "failed",
      error_message: error instanceof Error ? error.message.slice(0, 1000) : "Unknown processing error",
    }).eq("square_event_id", event.event_id);
    return NextResponse.json({ error: "Square webhook processing failed; Square may retry." }, { status: 500 });
  }
}

function squareConfigForWebhook() {
  const locationId = process.env.SQUARE_LOCATION_ID?.trim();
  if (!locationId) throw new Error("Square location is not configured.");
  return { locationId };
}
