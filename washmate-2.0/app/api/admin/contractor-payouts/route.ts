import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function authorize(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") {
    return { response: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  }
  return { user };
}

export async function GET(request: Request) {
  const auth = await authorize(request);
  if ("response" in auth) return auth.response;
  const db = createAdminClient();

  const [{ data: earnings, error: earningsError }, { data: batches, error: batchesError }] = await Promise.all([
    db.from("contractor_earnings")
      .select("id,order_id,contractor_id,amount_cents,currency,status,pricing_version,payout_batch_id,payout_provider,payout_reference,approved_at,scheduled_at,paid_at,failed_at,held_reason,failure_reason,created_at")
      .order("created_at", { ascending: false }).limit(250),
    db.from("contractor_payout_batches")
      .select("id,status,payout_provider,external_batch_reference,total_amount_cents,currency,created_by,approved_by,created_at,approved_at,completed_at")
      .order("created_at", { ascending: false }).limit(100),
  ]);
  if (earningsError || batchesError) return NextResponse.json({ error: "Contractor payout records could not be loaded." }, { status: 500 });

  const orderIds = [...new Set((earnings ?? []).map(row => row.order_id))];
  const contractorIds = [...new Set((earnings ?? []).map(row => row.contractor_id))];
  const [{ data: orders, error: ordersError }, { data: contractors, error: contractorsError }, { data: refunds, error: refundsError }, { data: squareRefunds, error: squareRefundsError }, { data: payments, error: paymentsError }] = await Promise.all([
    orderIds.length ? db.from("orders").select("id,order_number,status").in("id", orderIds) : Promise.resolve({ data: [], error: null }),
    contractorIds.length ? db.from("profiles").select("id,full_name").in("id", contractorIds) : Promise.resolve({ data: [], error: null }),
    orderIds.length ? db.from("refund_requests").select("id,order_id,status,requested_amount_cents,square_refund_id").in("order_id", orderIds) : Promise.resolve({ data: [], error: null }),
    orderIds.length ? db.from("square_refunds").select("square_refund_id,order_id,status,amount_cents,refund_request_id").in("order_id", orderIds) : Promise.resolve({ data: [], error: null }),
    orderIds.length ? db.from("payments").select("order_id,payment_provider").in("order_id", orderIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (ordersError || contractorsError || refundsError || squareRefundsError || paymentsError) return NextResponse.json({ error: "Contractor, order, payment, or refund details could not be loaded." }, { status: 500 });

  const orderById = new Map((orders ?? []).map(row => [row.id, row]));
  const paymentProviderByOrderId = new Map((payments ?? []).map(row => [row.order_id, row.payment_provider]));
  const contractorById = new Map((contractors ?? []).map(row => [row.id, row.full_name]));
  const refundsByOrder = new Map<string, Array<{ id: string; status: string; amount_cents: number; source: string }>>();
  for (const refund of refunds ?? []) {
    const existing = refundsByOrder.get(refund.order_id) ?? [];
    existing.push({
      id: refund.square_refund_id || refund.id,
      status: refund.status,
      amount_cents: refund.requested_amount_cents,
      source: "WashMate request",
    });
    refundsByOrder.set(refund.order_id, existing);
  }
  for (const refund of squareRefunds ?? []) {
    const existing = refundsByOrder.get(refund.order_id) ?? [];
    const index = existing.findIndex(item => item.id === refund.square_refund_id);
    const entry = {
      id: refund.square_refund_id,
      status: refund.status,
      amount_cents: refund.amount_cents,
      source: refund.refund_request_id ? "Square refund" : "External Square refund",
    };
    if (index >= 0) existing[index] = entry;
    else existing.push(entry);
    refundsByOrder.set(refund.order_id, existing);
  }
  return NextResponse.json({
    earnings: (earnings ?? []).map(row => {
      const order = orderById.get(row.order_id);
      return {
        ...row,
        order_number: order?.order_number ?? null,
        order_status: order?.status ?? "unknown",
        payment_provider: paymentProviderByOrderId.get(row.order_id) ?? "unknown",
        contractor_name: contractorById.get(row.contractor_id) || "Approved washer",
        refunds: refundsByOrder.get(row.order_id) ?? [],
      };
    }),
    batches: batches ?? [],
  });
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if ("response" in auth) return auth.response;
  const db = createAdminClient();
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";

  try {
    if (action === "approve_earning") {
      const earningId = String(body.earningId ?? "");
      if (!uuidPattern.test(earningId)) return NextResponse.json({ error: "A valid earning ID is required." }, { status: 400 });
      const { error } = await db.rpc("wm_approve_contractor_earning", {
        p_earning_id: earningId, p_admin_id: auth.user.id,
      });
      if (error) throw error;
      return NextResponse.json({ success: true, status: "approved" });
    }

    if (action === "create_batch") {
      const earningIds = Array.isArray(body.earningIds) ? body.earningIds.map(String) : [];
      const payoutProvider = String(body.payoutProvider ?? "");
      if (!earningIds.length || earningIds.length > 100 || earningIds.some((id: string) => !uuidPattern.test(id))) {
        return NextResponse.json({ error: "Select between 1 and 100 valid contractor earnings." }, { status: 400 });
      }
      if (new Set(earningIds).size !== earningIds.length) return NextResponse.json({ error: "Duplicate earnings were selected." }, { status: 400 });
      const { data, error } = await db.rpc("wm_create_contractor_payout_batch", {
        p_earning_ids: earningIds, p_payout_provider: payoutProvider, p_admin_id: auth.user.id,
      });
      if (error) throw error;
      return NextResponse.json({ success: true, batchId: data, status: "draft" });
    }

    if (action === "approve_batch") {
      const batchId = String(body.batchId ?? "");
      if (!uuidPattern.test(batchId)) return NextResponse.json({ error: "A valid payout batch ID is required." }, { status: 400 });
      const { error } = await db.rpc("wm_approve_contractor_payout_batch", {
        p_batch_id: batchId, p_admin_id: auth.user.id,
      });
      if (error) throw error;
      return NextResponse.json({ success: true, status: "approved" });
    }

    if (action === "cancel_batch") {
      const batchId = String(body.batchId ?? "");
      if (!uuidPattern.test(batchId)) return NextResponse.json({ error: "A valid payout batch ID is required." }, { status: 400 });
      const { error } = await db.rpc("wm_cancel_contractor_payout_batch", {
        p_batch_id: batchId, p_admin_id: auth.user.id,
      });
      if (error) throw error;
      return NextResponse.json({ success: true, status: "cancelled" });
    }

    if (action === "mark_paid" || action === "mark_failed") {
      const earningId = String(body.earningId ?? "");
      if (!uuidPattern.test(earningId)) return NextResponse.json({ error: "A valid earning ID is required." }, { status: 400 });
      const { data: earning, error: earningError } = await db.from("contractor_earnings")
        .select("order_id,status,payout_provider").eq("id", earningId).maybeSingle();
      if (earningError || !earning) return NextResponse.json({ error: "The scheduled payout record could not be verified." }, { status: 404 });
      const { data: payment, error: paymentError } = await db.from("payments")
        .select("payment_provider").eq("order_id", earning.order_id).maybeSingle();
      if (paymentError || payment?.payment_provider !== "square") {
        return NextResponse.json({ error: "Stripe earnings must be released through Stripe Connect. Manual payout records are reserved for historical Square payments." }, { status: 409 });
      }
      const paid = action === "mark_paid";
      const payoutReference = String(body.payoutReference ?? "").trim().slice(0, 200);
      const failureReason = String(body.failureReason ?? "").trim().slice(0, 1000);
      if (paid && !payoutReference) return NextResponse.json({ error: "Enter the exact external payout reference." }, { status: 400 });
      if (!paid && !failureReason) return NextResponse.json({ error: "Enter the reason the payout failed." }, { status: 400 });
      const { data, error } = await db.rpc("wm_record_contractor_payout_result", {
        p_earning_id: earningId,
        p_result: paid ? "paid" : "failed",
        p_payout_reference: paid ? payoutReference : null,
        p_failure_reason: paid ? null : failureReason,
        p_admin_id: auth.user.id,
      });
      if (error) throw error;
      return NextResponse.json({ success: true, status: paid ? "paid" : "failed", batchStatus: data });
    }

    return NextResponse.json({ error: "Choose a supported payout action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Contractor payout action failed.",
    }, { status: 409 });
  }
}
