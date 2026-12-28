import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSquarePlatformAccessToken, squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  try {
    const body = await request.json();
    const refundRequestId = String(body.refundRequestId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(refundRequestId)) {
      return NextResponse.json({ error: "A valid refund request ID is required." }, { status: 400 });
    }

    const { data: refundRequest, error: requestError } = await admin.from("refund_requests")
      .select("id,ticket_id,payment_id,order_id,requested_amount_cents,reason,status,square_refund_id")
      .eq("id", refundRequestId).maybeSingle();
    if (requestError || !refundRequest) return NextResponse.json({ error: "Refund request was not found." }, { status: 404 });
    if (refundRequest.square_refund_id) {
      return NextResponse.json({ error: "A Square refund has already been created for this request." }, { status: 409 });
    }
    if (!["approved", "failed"].includes(refundRequest.status)) {
      return NextResponse.json({ error: "Only a human-approved refund can be issued." }, { status: 409 });
    }

    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("id,order_id,amount_cents,status,payment_provider,square_payment_id,square_merchant_id,square_location_id")
      .eq("id", refundRequest.payment_id).eq("order_id", refundRequest.order_id).maybeSingle();
    if (paymentError || !payment || payment.payment_provider !== "square" || !["succeeded", "partially_refunded"].includes(payment.status) || !payment.square_payment_id) {
      return NextResponse.json({ error: "The original WashMate Square payment could not be verified. No refund was issued." }, { status: 409 });
    }

    // Never issue a customer refund while the related contractor earning
    // remains eligible for payout. A paid earning requires a separately
    // reviewed adjustment; this route does not silently claw back contractor pay.
    const { data: earning, error: earningLookupError } = await admin.from("contractor_earnings")
      .select("id,status").eq("order_id", refundRequest.order_id).maybeSingle();
    if (earningLookupError) {
      return NextResponse.json({ error: "The contractor earning record could not be checked. Staff must reconcile the order before issuing this refund." }, { status: 409 });
    }
    if (!earning) {
      const { data: orderForRefund, error: orderLookupError } = await admin.from("orders")
        .select("status").eq("id", refundRequest.order_id).maybeSingle();
      if (orderLookupError || !orderForRefund || !["cancelled", "refunded"].includes(orderForRefund.status)) {
        return NextResponse.json({ error: "The contractor earning record is not available. Staff must reconcile the order before issuing this refund." }, { status: 409 });
      }
      // A late Square capture after cancellation intentionally creates no contractor
      // earning; the customer refund can proceed because there is no contractor balance.
    } else {
      if (earning.status === "paid" || earning.status === "reversed") {
        return NextResponse.json({ error: "This order has a paid or reversed contractor earning. A staff-reviewed adjustment is required before the refund can be issued." }, { status: 409 });
      }
      if (earning.status !== "held") {
        if (!["pending", "approved", "scheduled", "failed"].includes(earning.status)) {
          return NextResponse.json({ error: "The contractor earning is in an unsupported state. Staff reconciliation is required before issuing this refund." }, { status: 409 });
        }
        const { data: heldEarning, error: holdError } = await admin.from("contractor_earnings").update({
          status: "held",
          held_reason: "Customer refund is approved or being issued; staff reconciliation required before contractor payout.",
          updated_at: new Date().toISOString(),
        }).eq("id", earning.id).eq("status", earning.status).select("id").maybeSingle();
        if (holdError || !heldEarning) {
          return NextResponse.json({ error: "The contractor earning could not be secured against payout. No customer refund was issued." }, { status: 409 });
        }
      }
    }

    let platformSquare: Awaited<ReturnType<typeof getSquarePlatformAccessToken>>;
    try {
      platformSquare = await getSquarePlatformAccessToken();
    } catch {
      return NextResponse.json({ error: "WashMate's Square merchant account is not configured. No refund was issued." }, { status: 503 });
    }
    if (payment.square_merchant_id !== platformSquare.merchantId || payment.square_location_id !== platformSquare.locationId) {
      return NextResponse.json({ error: "The original payment does not belong to WashMate's configured Square merchant location." }, { status: 409 });
    }

    const [{ data: previousRefunds, error: refundsError }, { data: previousSquareRefunds, error: squareRefundsError }] = await Promise.all([
      admin.from("refund_requests").select("square_refund_id,requested_amount_cents")
        .eq("payment_id", payment.id).neq("id", refundRequest.id)
        .in("status", ["pending_review", "approved", "processing", "succeeded"]),
      admin.from("square_refunds").select("square_refund_id,amount_cents")
        .eq("payment_id", payment.id).in("status", ["PENDING", "COMPLETED"]),
    ]);
    if (refundsError || squareRefundsError) return NextResponse.json({ error: "Existing refund requests could not be checked." }, { status: 500 });
    const squareRefundIds = new Set((previousSquareRefunds ?? []).map(item => item.square_refund_id));
    const squareRefundTotal = (previousSquareRefunds ?? []).reduce((sum, item) => sum + Number(item.amount_cents), 0);
    const requestOnlyTotal = (previousRefunds ?? [])
      .filter(item => !item.square_refund_id || !squareRefundIds.has(item.square_refund_id))
      .reduce((sum, item) => sum + Number(item.requested_amount_cents), 0);
    const priorAmount = squareRefundTotal + requestOnlyTotal;
    const remaining = Number(payment.amount_cents) - priorAmount;
    const amount = Number(refundRequest.requested_amount_cents);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > remaining) {
      return NextResponse.json({ error: "The requested refund exceeds the remaining refundable amount." }, { status: 409 });
    }

    const { data: locked, error: lockError } = await admin.from("refund_requests").update({
      status: "processing", updated_at: new Date().toISOString(),
    }).eq("id", refundRequest.id).eq("status", refundRequest.status).is("square_refund_id", null)
      .select("id").maybeSingle();
    if (lockError || !locked) return NextResponse.json({ error: "Another staff action already changed this refund. Refresh the review queue." }, { status: 409 });

    try {
      const response = await fetch(`${squareApiBase()}/v2/refunds`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${platformSquare.accessToken}`,
          "Square-Version": "2026-11-18",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idempotency_key: "wmr-" + refundRequest.id,
          payment_id: payment.square_payment_id,
          amount_money: { amount, currency: "USD" },
          reason: String(refundRequest.reason ?? "requested_by_customer").slice(0, 192),
        }),
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));
      let refund = result.refund;
      if (!response.ok || !refund?.id) throw new Error("Square did not accept the refund.");

      const { error: saveRefundError } = await admin.from("square_refunds").upsert({
        square_refund_id: refund.id,
        refund_request_id: refundRequest.id,
        payment_id: payment.id,
        order_id: payment.order_id,
        amount_cents: amount,
        app_fee_refunded_cents: 0,
        status: refund.status,
        reason: String(refundRequest.reason ?? "").slice(0, 192),
        updated_at: new Date().toISOString(),
      }, { onConflict: "square_refund_id" });
      if (saveRefundError) {
        const fallbackStatus = refund.status === "COMPLETED" ? "succeeded"
          : ["FAILED", "REJECTED"].includes(String(refund.status)) ? "failed" : "processing";
        const { error: linkError } = await admin.from("refund_requests").update({
          square_refund_id: refund.id,
          status: fallbackStatus,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).eq("id", refundRequest.id).eq("status", "processing");
        if (linkError) {
          return NextResponse.json({ error: "Square accepted the refund, but the request link still needs staff reconciliation. Do not submit another refund.", refundId: refund.id }, { status: 202 });
        }
        if (fallbackStatus === "failed") {
          const { data: otherOpenRefunds, error: otherRefundError } = await admin.from("refund_requests")
            .select("id").eq("order_id", payment.order_id).neq("id", refundRequest.id)
            .in("status", ["pending_review", "approved", "processing", "succeeded"]).limit(1);
          if (otherRefundError) return NextResponse.json({ error: "The refund failed, but related refund requests need staff review." }, { status: 202 });
          if (!otherOpenRefunds?.length) {
            const { error: releaseError } = await admin.from("contractor_earnings").update({
              status: "pending", held_reason: null, updated_at: new Date().toISOString(),
            }).eq("order_id", payment.order_id).eq("status", "held").ilike("held_reason", "Customer refund%");
            if (releaseError) return NextResponse.json({ error: "The refund failed, but contractor earnings still need staff review." }, { status: 202 });
          }
        }
        if (fallbackStatus === "succeeded") {
          const { data: succeededRequests, error: sumError } = await admin.from("refund_requests")
            .select("requested_amount_cents").eq("payment_id", payment.id).eq("status", "succeeded");
          if (sumError) return NextResponse.json({ error: "Square completed the refund, but payment totals need staff reconciliation.", refundId: refund.id }, { status: 202 });
          const refunded = (succeededRequests ?? []).reduce((sum, item) => sum + Number(item.requested_amount_cents), 0);
          const paymentStatus = refunded >= Number(payment.amount_cents) ? "refunded" : "partially_refunded";
          const { error: paymentUpdateError } = await admin.from("payments").update({
            status: paymentStatus, square_refund_id: refund.id, updated_at: new Date().toISOString(),
          }).eq("id", payment.id);
          if (paymentUpdateError) return NextResponse.json({ error: "Square completed the refund, but WashMate payment totals need staff reconciliation.", refundId: refund.id }, { status: 202 });
          if (paymentStatus === "refunded") {
            const { error: orderUpdateError } = await admin.from("orders").update({
              status: "refunded", updated_at: new Date().toISOString(),
            }).eq("id", payment.order_id);
            if (orderUpdateError) return NextResponse.json({ error: "Square completed the refund, but WashMate order status needs staff reconciliation.", refundId: refund.id }, { status: 202 });
          }
        }
        return NextResponse.json({ success: true, squareRefundId: refund.id, status: fallbackStatus, reconciliationWarning: "The Square refund ledger row could not be saved; the request and payment totals were reconciled." }, { status: 202 });
      }

      // A Square refund webhook can arrive before this request persists the
      // refund row. Re-read Square after saving the local link so a fast
      // completion event cannot be lost in that race.
      try {
        const latestResponse = await fetch(`${squareApiBase()}/v2/refunds/${encodeURIComponent(refund.id)}`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${platformSquare.accessToken}`,
            "Square-Version": "2026-11-18",
          },
          cache: "no-store",
        });
        const latestResult = await latestResponse.json().catch(() => ({}));
        if (latestResponse.ok && latestResult.refund?.id === refund.id) {
          refund = latestResult.refund;
          const { error: latestSaveError } = await admin.from("square_refunds").update({
            status: refund.status, updated_at: new Date().toISOString(),
          }).eq("square_refund_id", refund.id);
          if (latestSaveError) {
            return NextResponse.json({ error: "Square accepted the refund, but its latest status still needs reconciliation. Do not submit again.", refundId: refund.id }, { status: 202 });
          }
        }
      } catch {
        // Keep the original create response; the signed Square webhook remains
        // the authoritative asynchronous reconciliation path.
      }

      const nextStatus = refund.status === "COMPLETED" ? "succeeded"
        : ["FAILED", "REJECTED"].includes(String(refund.status)) ? "failed" : "processing";
      const { error: requestUpdateError } = await admin.from("refund_requests").update({
        status: nextStatus,
        square_refund_id: refund.id,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", refundRequest.id);
      if (requestUpdateError) {
        return NextResponse.json({ error: "Square accepted the refund. WashMate is still updating the request; do not submit again.", refundId: refund.id }, { status: 202 });
      }

      if (nextStatus === "failed") {
        const { data: otherOpenRefunds, error: otherRefundError } = await admin.from("refund_requests")
          .select("id").eq("order_id", payment.order_id).neq("id", refundRequest.id)
          .in("status", ["pending_review", "approved", "processing", "succeeded"]).limit(1);
        if (otherRefundError) return NextResponse.json({ error: "The refund failed, but related refund requests need staff review." }, { status: 500 });
        if (!otherOpenRefunds?.length) {
          const { error: releaseError } = await admin.from("contractor_earnings").update({
            status: "pending", held_reason: null, updated_at: new Date().toISOString(),
          }).eq("order_id", payment.order_id).eq("status", "held").ilike("held_reason", "Customer refund%");
          if (releaseError) return NextResponse.json({ error: "The refund failed, but the contractor hold needs staff reconciliation." }, { status: 500 });
        }
      }

      if (nextStatus === "succeeded") {
        const { data: completedRefunds, error: completedError } = await admin.from("refund_requests")
          .select("requested_amount_cents").eq("payment_id", payment.id).eq("status", "succeeded");
        if (completedError) return NextResponse.json({ error: "The refund succeeded, but payment totals need staff reconciliation." }, { status: 500 });
        const refunded = (completedRefunds ?? []).reduce((sum, item) => sum + Number(item.requested_amount_cents), 0);
        const paymentStatus = refunded >= Number(payment.amount_cents) ? "refunded" : "partially_refunded";
        const { error: paymentUpdateError } = await admin.from("payments").update({
          status: paymentStatus, square_refund_id: refund.id, updated_at: new Date().toISOString(),
        }).eq("id", payment.id);
        if (paymentUpdateError) {
          return NextResponse.json({ error: "Square completed the refund, but WashMate payment totals still need reconciliation.", refundId: refund.id }, { status: 202 });
        }
        if (paymentStatus === "refunded") {
          const { error: orderUpdateError } = await admin.from("orders").update({
            status: "refunded", updated_at: new Date().toISOString(),
          }).eq("id", payment.order_id);
          if (orderUpdateError) {
            return NextResponse.json({ error: "Square completed the refund, but WashMate order status still needs reconciliation.", refundId: refund.id }, { status: 202 });
          }
        }
      }

      await admin.from("support_messages").insert({
        ticket_id: refundRequest.ticket_id,
        sender_type: "system",
        body: nextStatus === "succeeded" ? "WashMate issued the approved refund. Square confirmed it succeeded."
          : nextStatus === "failed" ? "Square could not complete the approved refund. WashMate staff will review the result."
          : "WashMate submitted the approved refund to Square. It is processing and has not yet been confirmed complete.",
        metadata: { refund_request_id: refundRequest.id, square_refund_id: refund.id, refund_status: nextStatus },
      });
      return NextResponse.json({ success: true, squareRefundId: refund.id, status: nextStatus });
    } catch {
      await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", refundRequest.id).eq("status", "processing").is("square_refund_id", null);
      return NextResponse.json({ error: "Square could not confirm the refund. Staff should check Square before retrying." }, { status: 502 });
    }
  } catch {
    return NextResponse.json({ error: "Refund processing failed. Check Square before retrying." }, { status: 500 });
  }
}
