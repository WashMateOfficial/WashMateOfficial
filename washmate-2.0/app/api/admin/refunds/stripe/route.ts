import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StripeRefund = { id: string; amount: number; status?: string; charge?: string };

export async function POST(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  if (process.env.STRIPE_ENVIRONMENT?.trim().toLowerCase() !== "sandbox"
    || !process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_")
    || !process.env.STRIPE_WEBHOOK_SECRET?.trim().startsWith("whsec_")) {
    return NextResponse.json({ error: "Stripe sandbox refund processing is not fully configured." }, { status: 503 });
  }

  let refundRequestId = "";
  try {
    const body = await request.json().catch(() => null);
    refundRequestId = String(body?.refundRequestId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(refundRequestId)) {
      return NextResponse.json({ error: "A valid refund request ID is required." }, { status: 400 });
    }

    const { data: refundRequest, error: requestError } = await admin.from("refund_requests")
      .select("id,ticket_id,payment_id,order_id,requested_amount_cents,reason,status,stripe_refund_id,square_refund_id")
      .eq("id", refundRequestId).maybeSingle();
    if (requestError || !refundRequest) return NextResponse.json({ error: "Refund request was not found." }, { status: 404 });
    if (refundRequest.stripe_refund_id || refundRequest.square_refund_id) {
      return NextResponse.json({ error: "A provider refund has already been created for this request." }, { status: 409 });
    }
    if (!["approved", "failed"].includes(refundRequest.status)) {
      return NextResponse.json({ error: "Only a human-approved refund can be issued." }, { status: 409 });
    }

    const { data: payment, error: paymentError } = await admin.from("payments")
      .select("id,order_id,amount_cents,status,payment_provider,stripe_payment_intent_id,stripe_charge_id")
      .eq("id", refundRequest.payment_id).eq("order_id", refundRequest.order_id).maybeSingle();
    if (paymentError || !payment || payment.payment_provider !== "stripe"
      || !["succeeded", "partially_refunded"].includes(payment.status)
      || !payment.stripe_charge_id) {
      return NextResponse.json({ error: "The original WashMate Stripe payment could not be verified. No refund was issued." }, { status: 409 });
    }

    const { data: earning, error: earningError } = await admin.from("contractor_earnings")
      .select("id,status,stripe_transfer_id").eq("order_id", refundRequest.order_id).is("adjustment_of", null).maybeSingle();
    if (earningError) {
      return NextResponse.json({ error: "The washer earning could not be checked. No refund was issued." }, { status: 409 });
    }
    if (!earning) {
      const { data: orderForRefund, error: orderError } = await admin.from("orders")
        .select("status").eq("id", refundRequest.order_id).maybeSingle();
      if (orderError || !orderForRefund || !["cancelled", "refunded"].includes(orderForRefund.status)) {
        return NextResponse.json({ error: "The washer earning record is missing. Staff must reconcile the order before issuing this refund." }, { status: 409 });
      }
    } else if (earning.status !== "held" && earning.status !== "reversed") {
      if (!["pending", "approved", "scheduled", "failed", "paid"].includes(earning.status)) {
        return NextResponse.json({ error: "The washer earning is in an unsupported state. Staff reconciliation is required before issuing this refund." }, { status: 409 });
      }
      const { data: heldEarning, error: holdError } = await admin.from("contractor_earnings").update({
        status: "held",
        held_reason: "Customer refund is approved or being issued; Stripe webhook reconciliation is required before any further payout.",
        updated_at: new Date().toISOString(),
      }).eq("id", earning.id).eq("status", earning.status).select("id").maybeSingle();
      if (holdError || !heldEarning) {
        return NextResponse.json({ error: "The washer earning could not be secured against payout. No refund was issued." }, { status: 409 });
      }
    }

    const { data: earning, error: earningError } = await admin.from("contractor_earnings")
      .select("id,status,stripe_transfer_id").eq("order_id", refundRequest.order_id).is("adjustment_of", null).maybeSingle();
    if (earningError) {
      return NextResponse.json({ error: "The washer earning could not be checked. No refund was issued." }, { status: 409 });
    }
    if (!earning) {
      const { data: orderForRefund, error: orderError } = await admin.from("orders")
        .select("status").eq("id", refundRequest.order_id).maybeSingle();
      if (orderError || !orderForRefund || !["cancelled", "refunded"].includes(orderForRefund.status)) {
        return NextResponse.json({ error: "The washer earning record is missing. Staff must reconcile the order before issuing this refund." }, { status: 409 });
      }
    } else if (earning.status !== "held" && earning.status !== "reversed") {
      if (!["pending", "approved", "scheduled", "failed", "paid"].includes(earning.status)) {
        return NextResponse.json({ error: "The washer earning is in an unsupported state. Staff reconciliation is required before issuing this refund." }, { status: 409 });
      }
      const { data: heldEarning, error: holdError } = await admin.from("contractor_earnings").update({
        status: "held",
        held_reason: "Customer refund is approved or being issued; Stripe webhook reconciliation is required before any further payout.",
        updated_at: new Date().toISOString(),
      }).eq("id", earning.id).eq("status", earning.status).select("id").maybeSingle();
      if (holdError || !heldEarning) {
        return NextResponse.json({ error: "The washer earning could not be secured against payout. No refund was issued." }, { status: 409 });
      }
    }

    // Count provider-side refunds plus any outstanding WashMate requests that
    // have not yet been linked to a Stripe refund ID.
    const [previousRequestResult, stripeRefundResult] = await Promise.all([
      admin.from("refund_requests").select("id,requested_amount_cents,stripe_refund_id,status")
        .eq("payment_id", payment.id).neq("id", refundRequest.id)
        .in("status", ["pending_review", "approved", "processing", "succeeded"]),
      stripeRequest<{ data: StripeRefund[] }>(`/v1/charges/${encodeURIComponent(payment.stripe_charge_id)}/refunds?limit=100`),
    ]);
    const previousRequests = previousRequestResult.data;
    if (previousRequestResult.error) return NextResponse.json({ error: "Existing refund requests could not be checked." }, { status: 500 });
    const stripeRefunds = stripeRefundResult.data;
    if (!Array.isArray(stripeRefunds)) return NextResponse.json({ error: "Stripe's existing refunds could not be verified. No refund was issued." }, { status: 503 });

    const providerRefundTotal = stripeRefunds
      .filter((refund) => ["pending", "succeeded"].includes(String(refund.status)))
      .reduce((sum, refund) => sum + Number(refund.amount ?? 0), 0);
    const unissuedRequestTotal = (previousRequests ?? [])
      .filter((item) => !item.stripe_refund_id)
      .reduce((sum, item) => sum + Number(item.requested_amount_cents ?? 0), 0);
    const remaining = Number(payment.amount_cents) - providerRefundTotal - unissuedRequestTotal;
    const amount = Number(refundRequest.requested_amount_cents);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > remaining) {
      return NextResponse.json({ error: "The requested refund exceeds the remaining refundable amount." }, { status: 409 });
    }

    const { data: locked, error: lockError } = await admin.from("refund_requests").update({
      status: "processing", reviewed_by: user.id, reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", refundRequest.id).eq("status", refundRequest.status)
      .is("stripe_refund_id", null).is("square_refund_id", null)
      .select("id").maybeSingle();
    if (lockError || !locked) {
      return NextResponse.json({ error: "Another staff action already changed this refund. Refresh the review queue." }, { status: 409 });
    }

    // Do not set reverse_transfer: WashMate uses separate charges and transfers.
    // The signed charge.refunded webhook reverses a prior washer transfer for a
    // full refund and holds earnings for partial-refund reconciliation.
    const refund = await stripeRequest<StripeRefund>("/v1/refunds", {
      method: "POST",
      form: stripeForm({
        charge: payment.stripe_charge_id,
        amount,
        reason: "requested_by_customer",
        "metadata[washmate_refund_request_id]": refundRequest.id,
        "metadata[washmate_order_id]": refundRequest.order_id,
        "metadata[washmate_payment_id]": payment.id,
      }),
      idempotencyKey: `washmate-refund-${refundRequest.id}`,
    });
    if (!refund.id) throw new Error("Stripe did not return a refund ID.");

    const nextStatus = refund.status === "succeeded" ? "succeeded"
      : ["failed", "canceled"].includes(String(refund.status)) ? "failed" : "processing";
    const { data: savedRequest, error: saveError } = await admin.from("refund_requests").update({
      stripe_refund_id: refund.id,
      status: nextStatus,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", refundRequest.id).eq("status", "processing")
      .select("id").maybeSingle();
    if (saveError || !savedRequest) {
      const { data: currentRequest } = await admin.from("refund_requests")
        .select("stripe_refund_id,status").eq("id", refundRequest.id).maybeSingle();
      if (currentRequest?.stripe_refund_id === refund.id) {
        return NextResponse.json({ success: true, stripeRefundId: refund.id, status: currentRequest.status });
      }
      return NextResponse.json({
        error: "Stripe accepted the refund, but WashMate could not finish linking it to the request. Do not submit another refund; staff reconciliation is required.",
        stripeRefundId: refund.id,
      }, { status: 202 });
    }

    const { error: messageError } = await admin.from("support_messages").insert({
      ticket_id: refundRequest.ticket_id,
      sender_type: "system",
      body: nextStatus === "succeeded"
        ? "WashMate issued the approved refund. Stripe confirmed it succeeded."
        : nextStatus === "failed"
          ? "Stripe could not complete the approved refund. WashMate staff will review the result."
          : "WashMate submitted the approved refund to Stripe. It is processing and has not yet been confirmed complete.",
      metadata: { refund_request_id: refundRequest.id, stripe_refund_id: refund.id, refund_status: nextStatus },
    });
    if (messageError) {
      return NextResponse.json({
        success: true, stripeRefundId: refund.id, status: nextStatus,
        warning: "The refund was submitted, but the support-ticket audit message needs follow-up.",
      }, { status: 202 });
    }

    return NextResponse.json({ success: true, stripeRefundId: refund.id, status: nextStatus });
  } catch (error) {
    if (refundRequestId) {
      await admin.from("refund_requests").update({
        status: "failed", updated_at: new Date().toISOString(),
      }).eq("id", refundRequestId).eq("status", "processing").is("stripe_refund_id", null);
    }
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Stripe refund processing failed. Check Stripe before retrying.",
    }, { status: 502 });
  }
}
