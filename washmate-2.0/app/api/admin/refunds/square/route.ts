import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSquareSellerAccessToken, squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { supabase, user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  try {
    const body = await request.json();
    const refundRequestId = String(body.refundRequestId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(refundRequestId)) {
      return NextResponse.json({ error: "A valid refund request ID is required." }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: refundRequest, error: requestError } = await admin.from("refund_requests")
      .select("id,payment_id,order_id,customer_id,requested_amount_cents,reason,status,square_refund_id")
      .eq("id", refundRequestId).maybeSingle();
    if (requestError || !refundRequest) return NextResponse.json({ error: "Refund request was not found." }, { status: 404 });
    if (refundRequest.square_refund_id) {
      return NextResponse.json({ success: true, refundId: refundRequest.square_refund_id, alreadySubmitted: true });
    }
    if (refundRequest.status !== "pending_review") {
      return NextResponse.json({ error: "This refund request is not awaiting admin review." }, { status: 409 });
    }

    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("id,order_id,provider_id,amount_cents,status,payment_provider,square_payment_id,square_application_fee_cents")
      .eq("id", refundRequest.payment_id).eq("order_id", refundRequest.order_id).maybeSingle();
    if (paymentError || !payment || payment.payment_provider !== "square" || payment.status !== "succeeded" || !payment.square_payment_id || !payment.provider_id) {
      return NextResponse.json({ error: "This order does not have a completed Square seller payment that can be refunded here." }, { status: 409 });
    }

    const { data: previousRefunds, error: refundsError } = await admin.from("square_refunds")
      .select("amount_cents,app_fee_refunded_cents,status")
      .eq("payment_id", payment.id).in("status", ["PENDING", "COMPLETED"]);
    if (refundsError) return NextResponse.json({ error: "Existing refunds could not be checked." }, { status: 500 });
    const priorAmount = (previousRefunds ?? []).reduce((sum, item) => sum + Number(item.amount_cents), 0);
    const priorAppFee = (previousRefunds ?? []).reduce((sum, item) => sum + Number(item.app_fee_refunded_cents), 0);
    const remaining = Number(payment.amount_cents) - priorAmount;
    const amount = Number(refundRequest.requested_amount_cents);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > remaining) {
      return NextResponse.json({ error: "The requested refund exceeds the remaining refundable amount." }, { status: 409 });
    }

    const originalAppFee = Number(payment.square_application_fee_cents ?? 0);
    const remainingAppFee = Math.max(0, originalAppFee - priorAppFee);
    const appFeeRefund = amount === remaining
      ? remainingAppFee
      : Math.min(remainingAppFee, Math.round(originalAppFee * amount / Number(payment.amount_cents)));

    const seller = await getSquareSellerAccessToken(payment.provider_id);
    const response = await fetch(`${squareApiBase()}/v2/refunds`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${seller.accessToken}`,
        "Square-Version": "2026-11-18",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        idempotency_key: "wmr-" + refundRequest.id,
        payment_id: payment.square_payment_id,
        amount_money: { amount, currency: "USD" },
        ...(appFeeRefund > 0 ? { app_fee_money: { amount: appFeeRefund, currency: "USD" } } : {}),
        reason: String(refundRequest.reason).slice(0, 192),
      }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    const refund = result.refund;
    if (!response.ok || !refund?.id) {
      return NextResponse.json({ error: "Square did not accept this refund. Check the payment and try again." }, { status: 502 });
    }

    const { error: saveRefundError } = await admin.from("square_refunds").upsert({
      square_refund_id: refund.id,
      refund_request_id: refundRequest.id,
      payment_id: payment.id,
      order_id: payment.order_id,
      amount_cents: amount,
      app_fee_refunded_cents: appFeeRefund,
      status: refund.status,
      reason: String(refundRequest.reason).slice(0, 192),
      updated_at: new Date().toISOString(),
    }, { onConflict: "square_refund_id" });
    if (saveRefundError) {
      return NextResponse.json({ error: "Square accepted the refund, but WashMate is still saving its record. Do not submit another refund." }, { status: 202 });
    }

    const completed = refund.status === "COMPLETED";
    const { error: requestUpdateError } = await admin.from("refund_requests").update({
      status: completed ? "completed" : "approved",
      square_refund_id: refund.id,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", refundRequest.id);
    if (requestUpdateError) {
      return NextResponse.json({ error: "Square accepted the refund. WashMate is still updating the refund request; do not submit again.", refundId: refund.id }, { status: 202 });
    }

    if (completed) {
      const totalRefunded = priorAmount + amount;
      if (totalRefunded >= Number(payment.amount_cents)) {
        await Promise.all([
          admin.from("payments").update({ status: "refunded", square_refund_id: refund.id, updated_at: new Date().toISOString() }).eq("id", payment.id),
          admin.from("orders").update({ status: "refunded", updated_at: new Date().toISOString() }).eq("id", payment.order_id),
        ]);
      }
    }
    return NextResponse.json({ success: true, refundId: refund.id, refundStatus: refund.status, amountCents: amount });
  } catch {
    return NextResponse.json({ error: "Refund processing failed. Check Square before retrying." }, { status: 500 });
  }
}
