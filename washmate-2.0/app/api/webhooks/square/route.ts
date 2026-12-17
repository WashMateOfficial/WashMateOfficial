import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function validSquareSignature(rawBody: string, signature: string, notificationUrl: string, key: string) {
  const expected = createHmac("sha256", key).update(notificationUrl + rawBody).digest();
  let actual: Buffer;
  try { actual = Buffer.from(signature, "base64"); } catch { return false; }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-square-hmacsha256-signature") ?? "";
  const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const notificationUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  if (!signatureKey || !notificationUrl || !validSquareSignature(rawBody, signature, notificationUrl, signatureKey)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  try {
    const event = JSON.parse(rawBody) as {
      event_id?: string;
      type?: string;
      merchant_id?: string;
      data?: { object?: { payment?: Record<string, unknown>; refund?: Record<string, unknown>; dispute?: Record<string, unknown> } };
    };
    if (!event.event_id || !event.type) return NextResponse.json({ error: "Invalid event." }, { status: 400 });
    const admin = createAdminClient();
    const paymentId = String(event.data?.object?.payment?.id ?? "");
    const { data: claimed, error: claimError } = await admin.rpc("wm_claim_square_webhook_event", {
      p_event_id: event.event_id,
      p_event_type: event.type,
      p_merchant_id: event.merchant_id ?? null,
      p_payment_id: paymentId || null,
    });
    if (claimError) return NextResponse.json({ error: "Webhook event could not be claimed; retry required." }, { status: 500 });
    if (!claimed) return NextResponse.json({ received: true, duplicate: true });

    if (event.type === "oauth.authorization.revoked") {
      if (event.merchant_id) {
        await admin.from("square_seller_connections").update({
          connection_status: "revoked",
          access_token_ciphertext: "",
          refresh_token_ciphertext: "",
          updated_at: new Date().toISOString(),
        }).eq("merchant_id", event.merchant_id);
      }
    } else if (event.type === "payment.updated" || event.type === "payment.created") {
      const payment = event.data?.object?.payment;
      const squarePaymentId = String(payment?.id ?? "");
      const referenceId = String(payment?.reference_id ?? "");
      const status = String(payment?.status ?? "");
      if (!squarePaymentId || !referenceId) return NextResponse.json({ error: "Payment reference is missing; retry required." }, { status: 500 });
      const { data: localPayment, error: lookupError } = await admin.from("payments")
        .select("id,order_id,amount_cents,provider_id").eq("id", referenceId).maybeSingle();
      if (lookupError || !localPayment) return NextResponse.json({ error: "Payment record not found; retry required." }, { status: 500 });
      const { data: sellerConnection, error: sellerError } = await admin.from("square_seller_connections")
        .select("merchant_id").eq("provider_id", localPayment.provider_id).maybeSingle();
      if (sellerError || !sellerConnection || sellerConnection.merchant_id !== event.merchant_id) {
        return NextResponse.json({ error: "Square seller does not match the assigned washer." }, { status: 403 });
      }

      if (status === "COMPLETED") {
        const processingFeeCents = Array.isArray(payment?.processing_fee)
          ? (payment.processing_fee as Array<{ amount_money?: { amount?: number } }>).reduce((sum, item) => sum + Number(item.amount_money?.amount ?? 0), 0)
          : 0;
        const applicationFeeCents = Number(payment?.app_fee_money && (payment.app_fee_money as { amount?: number }).amount || 0);
        const { error: saveError } = await admin.from("payments").update({
          payment_provider: "square",
          square_payment_id: squarePaymentId,
          square_merchant_id: String(event.merchant_id ?? ""),
          square_location_id: String(payment?.location_id ?? ""),
          square_application_fee_cents: applicationFeeCents,
          square_processing_fee_cents: processingFeeCents,
          square_seller_proceeds_cents: Number(localPayment.amount_cents) - applicationFeeCents - processingFeeCents,
          status: "succeeded",
          updated_at: new Date().toISOString(),
        }).eq("id", localPayment.id);
        if (saveError) return NextResponse.json({ error: "Payment record could not be reconciled; retry required." }, { status: 500 });
        const [{ error: orderError }, { error: holdError }] = await Promise.all([
          admin.from("orders").update({ status: "placed", updated_at: new Date().toISOString() })
            .eq("id", localPayment.order_id).eq("status", "pending_payment"),
          admin.from("pickup_window_holds").update({
            status: "confirmed", confirmed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          }).eq("order_id", localPayment.order_id).eq("status", "held"),
        ]);
        if (orderError || holdError) return NextResponse.json({ error: "Order confirmation failed; retry required." }, { status: 500 });
      } else if (status === "CANCELED" || status === "FAILED") {
        await Promise.all([
          admin.from("payments").update({ status: "failed", square_payment_id: squarePaymentId, updated_at: new Date().toISOString() }).eq("id", localPayment.id),
          admin.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", localPayment.order_id).eq("status", "pending_payment"),
          admin.rpc("wm_release_pickup_window_hold", { p_order_id: localPayment.order_id }),
        ]);
      }
    } else if (event.type === "refund.created" || event.type === "refund.updated") {
      const refund = event.data?.object?.refund;
      const squarePaymentId = String(refund?.payment_id ?? "");
      const refundId = String(refund?.id ?? "");
      const refundStatus = String(refund?.status ?? "");
      if (squarePaymentId && refundId) {
        const { data: localPayment } = await admin.from("payments")
          .select("id,order_id,amount_cents,provider_id").eq("square_payment_id", squarePaymentId).maybeSingle();
        if (!localPayment) return NextResponse.json({ error: "Refund payment not found; retry required." }, { status: 500 });
        const { data: refundSeller } = await admin.from("square_seller_connections")
          .select("merchant_id").eq("provider_id", localPayment.provider_id).maybeSingle();
        if (!refundSeller || refundSeller.merchant_id !== event.merchant_id) {
          return NextResponse.json({ error: "Refund seller does not match the original payment." }, { status: 403 });
        }
        const refundedAmount = Number((refund?.amount_money as { amount?: number } | undefined)?.amount ?? 0);
        const appFeeRefunded = Number((refund?.app_fee_money as { amount?: number } | undefined)?.amount ?? 0);
        const { data: pendingRequests } = await admin.from("refund_requests")
          .select("id").eq("payment_id", localPayment.id).eq("status", "processing")
          .eq("requested_amount_cents", refundedAmount).is("square_refund_id", null).limit(2);
        const refundRequestId = pendingRequests?.length === 1 ? pendingRequests[0].id : null;
        const { error: refundSaveError } = await admin.from("square_refunds").upsert({
          square_refund_id: refundId,
          refund_request_id: refundRequestId,
          payment_id: localPayment.id,
          order_id: localPayment.order_id,
          amount_cents: Math.max(1, refundedAmount),
          app_fee_refunded_cents: Math.max(0, appFeeRefunded),
          status: refundStatus,
          reason: String(refund?.reason ?? "").slice(0, 192),
          updated_at: new Date().toISOString(),
        }, { onConflict: "square_refund_id" });
        if (refundSaveError) return NextResponse.json({ error: "Refund record could not be saved; retry required." }, { status: 500 });
        await admin.from("payments").update({
          square_refund_id: refundId,
          updated_at: new Date().toISOString(),
        }).eq("id", localPayment.id);
        if (refundRequestId) {
          await admin.from("refund_requests").update({
            status: refundStatus === "COMPLETED" ? "succeeded" : "processing",
            square_refund_id: refundId,
            updated_at: new Date().toISOString(),
          }).eq("id", refundRequestId);
        } else {
          await admin.from("refund_requests").update({
            status: refundStatus === "COMPLETED" ? "succeeded" : "processing",
            square_refund_id: refundId,
            updated_at: new Date().toISOString(),
          }).eq("square_refund_id", refundId);
        }

        const { data: completedRefunds } = await admin.from("square_refunds")
          .select("amount_cents").eq("payment_id", localPayment.id).eq("status", "COMPLETED");
        const totalRefunded = (completedRefunds ?? []).reduce((sum, item) => sum + Number(item.amount_cents), 0);
        if (totalRefunded > 0) {
          const fullyRefunded = totalRefunded >= Number(localPayment.amount_cents);
          await admin.from("payments").update({
            status: fullyRefunded ? "refunded" : "partially_refunded",
            updated_at: new Date().toISOString(),
          }).eq("id", localPayment.id);
          if (fullyRefunded) {
            await admin.from("orders").update({ status: "refunded", updated_at: new Date().toISOString() }).eq("id", localPayment.order_id);
          }
        }
      }
    } else if (event.type.startsWith("dispute.")) {
      const dispute = event.data?.object?.dispute;
      const disputeId = String(dispute?.id ?? "");
      const squarePaymentId = String(dispute?.payment_id ?? "");
      if (disputeId && squarePaymentId) {
        const { data: localPayment } = await admin.from("payments")
          .select("id,order_id,provider_id").eq("square_payment_id", squarePaymentId).maybeSingle();
        if (!localPayment) return NextResponse.json({ error: "Dispute payment not found; retry required." }, { status: 500 });
        const { data: disputeSeller } = await admin.from("square_seller_connections")
          .select("merchant_id").eq("provider_id", localPayment.provider_id).maybeSingle();
        if (!disputeSeller || disputeSeller.merchant_id !== event.merchant_id) {
          return NextResponse.json({ error: "Dispute seller does not match the original payment." }, { status: 403 });
        }
        const { error: disputeError } = await admin.from("square_disputes").upsert({
          dispute_id: disputeId,
          payment_id: localPayment.id,
          order_id: localPayment.order_id,
          merchant_id: event.merchant_id ?? null,
          reason: String(dispute?.reason ?? "").slice(0, 120),
          state: String(dispute?.state ?? "UNKNOWN"),
          amount_cents: Number((dispute?.amount_money as { amount?: number } | undefined)?.amount ?? 0),
          due_at: dispute?.due_at ?? null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "dispute_id" });
        if (disputeError) return NextResponse.json({ error: "Dispute record could not be saved; retry required." }, { status: 500 });
      }
    }

    const { error: eventError } = await admin.from("square_payment_events").update({
      processing_status: "processed",
      processed_at: new Date().toISOString(),
      last_error: null,
    }).eq("event_id", event.event_id);
    if (eventError) return NextResponse.json({ error: "Webhook event completion could not be recorded; retry required." }, { status: 500 });
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json({ error: "Webhook processing failed; retry required." }, { status: 500 });
  }
}
