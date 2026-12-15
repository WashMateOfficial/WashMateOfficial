import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSquareSellerAccessToken, squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

type SquarePaymentResponse = {
  payment?: {
    id: string;
    status: string;
    amount_money?: { amount?: number };
    app_fee_money?: { amount?: number };
    processing_fee?: Array<{ amount_money?: { amount?: number } }>;
    reference_id?: string;
    location_id?: string;
  };
  errors?: Array<{ code?: string }>;
};

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const fail = (message: string, status = 400) => NextResponse.json({ error: message, requestId }, { status });
  try {
    const { supabase, user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in before paying.", 401);
    const body = await request.json();
    const orderId = String(body.orderId ?? "");
    const sourceId = String(body.sourceId ?? "");
    const verificationToken = typeof body.verificationToken === "string" ? body.verificationToken : undefined;
    if (!/^[0-9a-f-]{36}$/i.test(orderId) || sourceId.length < 8 || sourceId.length > 2048) return fail("The payment information is incomplete.");

    const { data: order, error: orderError } = await supabase.from("orders")
      .select("id,order_number,customer_id,provider_id,status,total_cents,subtotal_cents,commission_cents,commission_rate_bps,provider_assigned_at")
      .eq("id", orderId).eq("customer_id", user.id).maybeSingle();
    if (orderError || !order) return fail("We could not find this booking.", 404);
    if (order.status !== "pending_payment" || !order.provider_id || !order.provider_assigned_at) {
      return fail("This booking is not ready for payment. Please start a new booking.", 409);
    }
    const admin = createAdminClient();
    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("id,status,amount_cents,provider_id,payment_provider,square_payment_id")
      .eq("order_id", orderId).eq("customer_id", user.id).maybeSingle();
    if (paymentError || !payment || payment.provider_id !== order.provider_id || payment.payment_provider !== "square") {
      return fail("The secure payment record could not be verified.", 409);
    }
    if (payment.status === "succeeded" && payment.square_payment_id) {
      return NextResponse.json({ success: true, orderId, orderNumber: order.order_number, alreadyPaid: true });
    }
    if (payment.status !== "pending" || payment.amount_cents !== order.total_cents) return fail("This payment is no longer payable.", 409);

    const seller = await getSquareSellerAccessToken(order.provider_id);
    const totalCents = Number(order.total_cents);
    const commissionCents = Number(order.commission_cents);
    const serviceSubtotalCents = Number(order.subtotal_cents);
    if (![totalCents, commissionCents, serviceSubtotalCents].every(Number.isSafeInteger)
      || totalCents < 1 || commissionCents < 0 || commissionCents > serviceSubtotalCents
      || commissionCents > Math.floor(totalCents * (totalCents < 500 ? 0.6 : 0.9))) {
      return fail("The saved order total or commission is invalid. No payment was taken.", 500);
    }

    const paymentResponse = await fetch(`${squareApiBase()}/v2/payments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${seller.accessToken}`,
        "Square-Version": "2026-11-18",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source_id: sourceId,
        idempotency_key: `wm-${payment.id}`,
        amount_money: { amount: totalCents, currency: "USD" },
        app_fee_money: { amount: commissionCents, currency: "USD" },
        location_id: seller.locationId,
        reference_id: payment.id,
        buyer_email_address: user.email ?? undefined,
        autocomplete: true,
        ...(verificationToken ? { verification_token: verificationToken } : {}),
        note: `WashMate order #${order.order_number}`,
      }),
      cache: "no-store",
    });
    const result = await paymentResponse.json().catch(() => ({})) as SquarePaymentResponse;
    if (!paymentResponse.ok || !result.payment?.id) {
      await Promise.all([
        admin.from("payments").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", payment.id).eq("status", "pending"),
        admin.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", orderId).eq("status", "pending_payment"),
        admin.rpc("wm_release_pickup_window_hold", { p_order_id: orderId }),
      ]);
      return fail("Square could not complete this payment. No order was confirmed. Please try again.", 402);
    }

    const squarePayment = result.payment;
    const processingFeeCents = (squarePayment.processing_fee ?? [])
      .reduce((sum, fee) => sum + Number(fee.amount_money?.amount ?? 0), 0);
    const sellerProceedsCents = totalCents - commissionCents - processingFeeCents;
    const completed = squarePayment.status === "COMPLETED";
    const { error: saveError } = await admin.from("payments").update({
      square_payment_id: squarePayment.id,
      square_merchant_id: seller.merchantId,
      square_location_id: seller.locationId,
      square_application_fee_cents: commissionCents,
      square_processing_fee_cents: processingFeeCents,
      square_seller_proceeds_cents: sellerProceedsCents,
      status: completed ? "succeeded" : "pending",
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id);
    if (saveError) {
      // Square has accepted the payment. Do not cancel the order or retry with a new key;
      // the signed webhook can reconcile this payment by its reference_id.
      return fail("Square accepted the payment, but WashMate is still confirming the order. Please do not pay again.", 202);
    }

    if (completed) {
      const [{ error: orderUpdateError }, { error: holdError }] = await Promise.all([
        admin.from("orders").update({ status: "placed", updated_at: new Date().toISOString() })
          .eq("id", orderId).eq("customer_id", user.id).eq("status", "pending_payment"),
        admin.from("pickup_window_holds").update({
          status: "confirmed", confirmed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq("order_id", orderId).eq("customer_id", user.id).eq("status", "held"),
      ]);
      if (orderUpdateError || holdError) {
        return fail("Your payment was received. WashMate is confirming your pickup reservation; please do not pay again.", 202);
      }
    }
    return NextResponse.json({
      success: completed,
      processing: !completed,
      orderId,
      orderNumber: order.order_number,
      paymentStatus: squarePayment.status,
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "washmate_square_payment_failed", requestId, errorType: error instanceof Error ? error.name : "UnknownError" }));
    return fail("We could not verify the payment request. If you see a charge, do not retry; contact WashMate with your order number.", 503);
  }
}
