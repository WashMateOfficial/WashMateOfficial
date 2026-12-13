import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type SquareRefund = { id: string; status?: string };

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  const { id } = await context.params;
  const { data: refund, error } = await admin.from("refund_requests")
    .select("id,ticket_id,payment_id,order_id,requested_amount_cents,status,square_refund_id")
    .eq("id", id).maybeSingle();
  if (error || !refund) return NextResponse.json({ error: "Refund request not found." }, { status: 404 });
  if (![ "approved", "failed" ].includes(refund.status)) return NextResponse.json({ error: "Only a human-approved refund can be issued." }, { status: 409 });
  if (refund.square_refund_id) return NextResponse.json({ error: "A Square refund has already been created for this request." }, { status: 409 });

  const token = process.env.SQUARE_ACCESS_TOKEN?.trim();
  const environment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
  if (!token || !["sandbox", "production"].includes(environment ?? "")) {
    return NextResponse.json({ error: "Square refunds are not configured. The approved request remains on hold." }, { status: 503 });
  }
  if (isPreviewHost && environment !== "sandbox") {
    return NextResponse.json({ error: "The WashMate preview can issue sandbox refunds only. No live refund was attempted." }, { status: 503 });
  }

  const { data: payment, error: paymentError } = await admin.from("payments")
    .select("square_payment_id,amount_cents,status,payment_provider")
    .eq("id", refund.payment_id).single();
  if (paymentError || payment?.payment_provider !== "square" || !payment.square_payment_id ||
      !["succeeded", "partially_refunded"].includes(payment.status)) {
    return NextResponse.json({ error: "The original Square payment could not be verified. No refund was issued." }, { status: 409 });
  }
  const { data: paymentRefunds, error: refundTotalsError } = await admin.from("refund_requests")
    .select("id,requested_amount_cents,status").eq("payment_id", refund.payment_id);
  if (refundTotalsError) return NextResponse.json({ error: "Could not verify previous refunds. No refund was issued." }, { status: 500 });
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
  }).eq("id", refund.id).eq("status", refund.status).select("id").maybeSingle();
  if (lockError) return NextResponse.json({ error: "Could not reserve this approved refund for processing." }, { status: 500 });
  if (!locked) return NextResponse.json({ error: "Another staff action already changed this refund. Refresh the review queue." }, { status: 409 });

  const base = environment === "sandbox" ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";
  let squareRefund: SquareRefund;
  try {
    const response = await fetch(`${base}/v2/refunds`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Square-Version": "2026-11-18",
      },
      body: JSON.stringify({
        idempotency_key: `wmr_${refund.id.replace(/-/g, "").slice(0, 32)}`,
        payment_id: payment.square_payment_id,
        amount_money: { amount: refund.requested_amount_cents, currency: "USD" },
        reason: "WashMate approved customer refund",
      }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({})) as { refund?: SquareRefund };
    if (!response.ok || !data.refund?.id) {
      await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", refund.id).eq("status", "processing");
      console.error(JSON.stringify({ event: "washmate_square_refund_create_failed", status: response.status }));
      return NextResponse.json({ error: "Square could not process the approved refund. Staff should review Square before retrying." }, { status: 502 });
    }
    squareRefund = data.refund;
  } catch (error) {
    await admin.from("refund_requests").update({ status: "failed", updated_at: new Date().toISOString() })
      .eq("id", refund.id).eq("status", "processing");
    console.error(JSON.stringify({ event: "washmate_square_refund_unhandled_error", errorType: error instanceof Error ? error.name : "UnknownError" }));
    return NextResponse.json({ error: "Square could not process the approved refund. Staff review is required." }, { status: 502 });
  }

  const squareStatus = squareRefund.status ?? "";
  const nextStatus = squareStatus === "COMPLETED" ? "succeeded"
    : ["FAILED", "REJECTED"].includes(squareStatus) ? "failed" : "processing";
  const { error: updateError } = await admin.from("refund_requests").update({
    status: nextStatus,
    square_refund_id: squareRefund.id,
    updated_at: new Date().toISOString(),
  }).eq("id", refund.id);
  if (updateError) {
    console.error(JSON.stringify({ event: "washmate_square_refund_reference_save_failed", squareRefundId: squareRefund.id }));
    return NextResponse.json({ error: "Square created a refund, but WashMate could not save its reference. Staff must reconcile this refund in Square before taking further action." }, { status: 500 });
  }

  if (nextStatus === "succeeded") {
    const { data: completed, error: completedError } = await admin.from("refund_requests")
      .select("requested_amount_cents").eq("payment_id", refund.payment_id).eq("status", "succeeded");
    if (completedError) return NextResponse.json({ error: "The refund succeeded, but WashMate could not reconcile payment totals. Staff review is required." }, { status: 500 });
    const refunded = (completed ?? []).reduce((sum, row) => sum + row.requested_amount_cents, 0);
    const paymentStatus = refunded >= payment.amount_cents ? "refunded" : "partially_refunded";
    const { error: paymentUpdateError } = await admin.from("payments").update({
      status: paymentStatus, updated_at: new Date().toISOString(),
    }).eq("id", refund.payment_id);
    if (paymentUpdateError) return NextResponse.json({ error: "The refund succeeded, but WashMate could not update the payment record. Staff review is required." }, { status: 500 });
    if (paymentStatus === "refunded") {
      const { error: orderError } = await admin.from("orders").update({
        status: "refunded", updated_at: new Date().toISOString(),
      }).eq("id", refund.order_id).neq("status", "refunded");
      if (orderError) return NextResponse.json({ error: "The refund succeeded, but WashMate could not update the order status. Staff review is required." }, { status: 500 });
    }
  }

  const { error: messageError } = await admin.from("support_messages").insert({
    ticket_id: refund.ticket_id,
    sender_type: "system",
    body: nextStatus === "succeeded" ? "WashMate issued the approved refund. Square confirmed it succeeded."
      : nextStatus === "failed" ? "Square could not complete the approved refund. WashMate staff will review the result."
      : "WashMate submitted the approved refund to Square. It is processing and has not yet been confirmed complete.",
    metadata: { refund_request_id: refund.id, square_refund_id: squareRefund.id },
  });
  if (messageError) console.error("Could not add Square refund status to support history", squareRefund.id);
  return NextResponse.json({ success: true, squareRefundId: squareRefund.id, status: nextStatus });
}
