import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  const { id } = await context.params;
  const { data: refund, error } = await admin.from("refund_requests")
    .select("id,ticket_id,payment_id,order_id,requested_amount_cents,status,stripe_refund_id,square_refund_id")
    .eq("id", id).maybeSingle();
  if (error || !refund) return NextResponse.json({ error: "Refund request not found." }, { status: 404 });
  if (!["approved", "failed"].includes(refund.status)) {
    return NextResponse.json({ error: "Only a human-approved refund can be issued." }, { status: 409 });
  }
  if (refund.stripe_refund_id) {
    return NextResponse.json({ error: "A Stripe refund has already been created for this request." }, { status: 409 });
  }
  if (refund.square_refund_id) {
    return NextResponse.json({ error: "This request already has a Square refund reference. Reconcile the historical Square refund instead of issuing a second refund through Stripe." }, { status: 409 });
  }

  const { data: providerPayment, error: providerPaymentError } = await admin.from("payments")
    .select("stripe_payment_intent_id,square_payment_id,amount_cents,status,payment_provider")
    .eq("id", refund.payment_id).single();
  if (providerPaymentError || !providerPayment) {
    return NextResponse.json({ error: "The original payment could not be verified. No refund was issued." }, { status: 409 });
  }

  if (providerPayment.payment_provider === "square") {
    const squareToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
    const squareEnvironment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
    const hostname = new URL(request.url).hostname;
    const isTestHost = hostname.includes("test") || hostname.includes("preview");
    if (!squareToken || !["sandbox", "production"].includes(squareEnvironment ?? "") || !providerPayment.square_payment_id) {
      return NextResponse.json({ error: "Square refunds are not configured. The approved request remains on hold." }, { status: 503 });
    }
    if (isTestHost && squareEnvironment !== "sandbox") {
      return NextResponse.json({ error: "The WashMate test service can issue Sandbox refunds only." }, { status: 503 });
    }
    if (!["succeeded", "partially_refunded"].includes(providerPayment.status)) {
      return NextResponse.json({ error: "The original Square payment is not in a refundable state." }, { status: 409 });
    }

    const { data: priorRefunds, error: totalsError } = await admin.from("refund_requests")
      .select("id,requested_amount_cents,status").eq("payment_id", refund.payment_id);
    if (totalsError) return NextResponse.json({ error: "Could not verify previous refunds. No refund was issued." }, { status: 500 });
    const reservedCents = (priorRefunds ?? []).reduce((sum, row) =>
      row.id !== refund.id && ["succeeded", "processing", "approved"].includes(row.status)
        ? sum + Number(row.requested_amount_cents) : sum, 0);
    const remainingCents = Number(providerPayment.amount_cents) - reservedCents;
    if (!Number.isSafeInteger(refund.requested_amount_cents) || refund.requested_amount_cents <= 0 ||
        refund.requested_amount_cents > remainingCents) {
      return NextResponse.json({ error: "The requested refund amount exceeds the remaining refundable balance." }, { status: 400 });
    }

    const { data: locked, error: lockError } = await admin.from("refund_requests").update({
      status: "processing", updated_at: new Date().toISOString(),
    }).eq("id", refund.id).eq("status", refund.status).is("stripe_refund_id", null).is("square_refund_id", null)
      .select("id").maybeSingle();
    if (lockError) return NextResponse.json({ error: "Could not reserve this approved refund for processing." }, { status: 500 });
    if (!locked) return NextResponse.json({ error: "Another staff action already changed this refund. Refresh the review queue." }, { status: 409 });

    const squareBaseUrl = squareEnvironment === "sandbox" ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";
    let squareRefund: { id?: string; status?: string };
    try {
      const response = await fetch(squareBaseUrl + "/v2/refunds", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + squareToken,
          "Square-Version": "2026-11-18",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idempotency_key: "wm-refund-" + refund.id.replace(/-/g, ""),
          payment_id: providerPayment.square_payment_id,
          amount_money: { amount: refund.requested_amount_cents, currency: "USD" },
          reason: ("WashMate approved refund request " + refund.id).slice(0, 192),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => ({}));
      squareRefund = data.refund ?? {};
      if (!response.ok || !squareRefund.id) {
        await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("id", refund.id).eq("status", "processing").is("square_refund_id", null);
        console.error(JSON.stringify({ event: "washmate_square_refund_create_failed", status: response.status }));
        return NextResponse.json({ error: "Square could not confirm the approved refund. Staff should review Square before retrying." }, { status: 502 });
      }
    } catch (error) {
      await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", refund.id).eq("status", "processing").is("square_refund_id", null);
      console.error(JSON.stringify({ event: "washmate_square_refund_unavailable", errorType: error instanceof Error ? error.name : "UnknownError" }));
      return NextResponse.json({ error: "Square refunds are temporarily unavailable. Staff should review Square before retrying." }, { status: 502 });
    }

    const nextStatus = squareRefund.status === "COMPLETED" ? "succeeded"
      : ["FAILED", "REJECTED"].includes(squareRefund.status ?? "") ? "failed" : "processing";
    const { error: saveError } = await admin.from("refund_requests").update({
      status: nextStatus, square_refund_id: squareRefund.id, updated_at: new Date().toISOString(),
    }).eq("id", refund.id).eq("status", "processing");
    if (saveError) {
      console.error(JSON.stringify({ event: "washmate_square_refund_reference_save_failed" }));
      return NextResponse.json({ error: "Square created the refund, but WashMate could not save its reference. Staff must reconcile it in Square." }, { status: 500 });
    }

    if (nextStatus === "succeeded") {
      const { data: completed, error: completedError } = await admin.from("refund_requests")
        .select("requested_amount_cents").eq("payment_id", refund.payment_id).eq("status", "succeeded");
      if (completedError) return NextResponse.json({ error: "The refund succeeded, but WashMate could not reconcile payment totals. Staff review is required." }, { status: 500 });
      const refunded = (completed ?? []).reduce((sum, row) => sum + row.requested_amount_cents, 0);
      const paymentStatus = refunded >= providerPayment.amount_cents ? "refunded" : "partially_refunded";
      const { error: paymentUpdateError } = await admin.from("payments").update({ status: paymentStatus, updated_at: new Date().toISOString() })
        .eq("id", refund.payment_id).eq("payment_provider", "square");
      if (paymentUpdateError) return NextResponse.json({ error: "The refund succeeded, but WashMate could not update the payment record." }, { status: 500 });
      if (paymentStatus === "refunded") {
        const { error: orderError } = await admin.from("orders").update({ status: "refunded", updated_at: new Date().toISOString() })
          .eq("id", refund.order_id).neq("status", "refunded");
        if (orderError) return NextResponse.json({ error: "The refund succeeded, but WashMate could not update the order status." }, { status: 500 });
      }
    }

    const { error: messageError } = await admin.from("support_messages").insert({
      ticket_id: refund.ticket_id, sender_type: "system",
      body: nextStatus === "succeeded" ? "WashMate issued the approved refund. Square confirmed it succeeded."
        : nextStatus === "failed" ? "Square could not complete the approved refund. WashMate staff will review the result."
        : "WashMate submitted the approved refund to Square. It is processing and has not yet been confirmed complete.",
      metadata: { refund_request_id: refund.id, square_refund_id: squareRefund.id },
    });
    if (messageError) console.error("Could not add Square refund status to support history");
    return NextResponse.json({ success: true, squareRefundId: squareRefund.id, status: nextStatus });
  }

  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const stripeMode = secretKey?.startsWith("sk_live_") ? "live" : secretKey?.startsWith("sk_test_") ? "test" : null;
  const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
  if (!secretKey || !stripeMode) {
    return NextResponse.json({ error: "Stripe refunds are not configured. The approved request remains on hold." }, { status: 503 });
  }
  if (isPreviewHost && stripeMode !== "test") {
    return NextResponse.json({ error: "The WashMate preview can issue test-mode refunds only. No live refund was attempted." }, { status: 503 });
  }

  const stripe = new Stripe(secretKey);
  const { data: payment, error: paymentError } = await admin.from("payments")
    .select("stripe_payment_intent_id,amount_cents,status,payment_provider")
    .eq("id", refund.payment_id).single();
  if (paymentError || payment?.payment_provider !== "stripe" || !payment.stripe_payment_intent_id ||
      !["succeeded", "partially_refunded"].includes(payment.status)) {
    return NextResponse.json({ error: "The original Stripe payment could not be verified. No refund was issued." }, { status: 409 });
  }

  const { data: paymentRefunds, error: refundTotalsError } = await admin.from("refund_requests")
    .select("id,requested_amount_cents,status").eq("payment_id", refund.payment_id);
  if (refundTotalsError) {
    return NextResponse.json({ error: "Could not verify previous refunds. No refund was issued." }, { status: 500 });
  }
  const reservedCents = (paymentRefunds ?? []).reduce((sum, row) =>
    row.id !== refund.id && ["succeeded", "processing", "approved"].includes(row.status)
      ? sum + Number(row.requested_amount_cents) : sum, 0);
  const remainingCents = Number(payment.amount_cents) - reservedCents;
  if (!Number.isSafeInteger(refund.requested_amount_cents) || refund.requested_amount_cents <= 0 ||
      refund.requested_amount_cents > remainingCents) {
    return NextResponse.json({ error: "The requested refund amount exceeds the remaining refundable balance." }, { status: 400 });
  }

  const { data: locked, error: lockError } = await admin.from("refund_requests").update({
    status: "processing", updated_at: new Date().toISOString(),
  }).eq("id", refund.id).eq("status", refund.status).is("stripe_refund_id", null).select("id").maybeSingle();
  if (lockError) return NextResponse.json({ error: "Could not reserve this approved refund for processing." }, { status: 500 });
  if (!locked) return NextResponse.json({ error: "Another staff action already changed this refund. Refresh the review queue." }, { status: 409 });

  let stripeRefund: Stripe.Refund;
  try {
    stripeRefund = await stripe.refunds.create({
      payment_intent: payment.stripe_payment_intent_id,
      amount: refund.requested_amount_cents,
      reason: "requested_by_customer",
      metadata: {
        washmate_refund_request_id: refund.id,
        washmate_payment_id: refund.payment_id,
        washmate_order_id: refund.order_id,
      },
    }, { idempotencyKey: `washmate-refund-${refund.id}` });
  } catch (error) {
    await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() })
      .eq("id", refund.id).eq("status", "processing").is("stripe_refund_id", null);
    console.error(JSON.stringify({
      event: "washmate_stripe_refund_create_failed",
      errorType: error instanceof Error ? error.name : "UnknownError",
    }));
    return NextResponse.json({ error: "Stripe could not confirm the approved refund. Staff should review Stripe before retrying." }, { status: 502 });
  }

  const nextStatus = stripeRefund.status === "succeeded" ? "succeeded"
    : ["failed", "canceled"].includes(stripeRefund.status ?? "") ? "failed" : "processing";
  const { error: updateError } = await admin.from("refund_requests").update({
    status: nextStatus,
    stripe_refund_id: stripeRefund.id,
    updated_at: new Date().toISOString(),
  }).eq("id", refund.id);
  if (updateError) {
    console.error(JSON.stringify({ event: "washmate_stripe_refund_reference_save_failed", stripeRefundId: stripeRefund.id }));
    return NextResponse.json({ error: "Stripe created the refund, but WashMate could not save its reference. Staff must reconcile this refund in Stripe before taking further action." }, { status: 500 });
  }

  if (nextStatus === "succeeded") {
    const { data: completed, error: completedError } = await admin.from("refund_requests")
      .select("requested_amount_cents").eq("payment_id", refund.payment_id).eq("status", "succeeded");
    if (completedError) {
      return NextResponse.json({ error: "The refund succeeded, but WashMate could not reconcile payment totals. Staff review is required." }, { status: 500 });
    }
    const refunded = (completed ?? []).reduce((sum, row) => sum + row.requested_amount_cents, 0);
    const paymentStatus = refunded >= payment.amount_cents ? "refunded" : "partially_refunded";
    const { error: paymentUpdateError } = await admin.from("payments").update({
      status: paymentStatus, updated_at: new Date().toISOString(),
    }).eq("id", refund.payment_id).eq("payment_provider", "stripe");
    if (paymentUpdateError) {
      return NextResponse.json({ error: "The refund succeeded, but WashMate could not update the payment record. Staff review is required." }, { status: 500 });
    }
    if (paymentStatus === "refunded") {
      const { error: orderError } = await admin.from("orders").update({
        status: "refunded", updated_at: new Date().toISOString(),
      }).eq("id", refund.order_id).neq("status", "refunded");
      if (orderError) {
        return NextResponse.json({ error: "The refund succeeded, but WashMate could not update the order status. Staff review is required." }, { status: 500 });
      }
    }
  }

  const { error: messageError } = await admin.from("support_messages").insert({
    ticket_id: refund.ticket_id,
    sender_type: "system",
    body: nextStatus === "succeeded" ? "WashMate issued the approved refund. Stripe confirmed it succeeded."
      : nextStatus === "failed" ? "Stripe could not complete the approved refund. WashMate staff will review the result."
      : "WashMate submitted the approved refund to Stripe. It is processing and has not yet been confirmed complete.",
    metadata: { refund_request_id: refund.id, stripe_refund_id: stripeRefund.id },
  });
  if (messageError) console.error("Could not add Stripe refund status to support history", stripeRefund.id);
  return NextResponse.json({ success: true, stripeRefundId: stripeRefund.id, status: nextStatus });
}
