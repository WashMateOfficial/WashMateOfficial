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
    db.from("wm_production_contractor_earnings")
      .select("id,order_id,contractor_id,amount_cents,currency,status,pricing_version,payout_batch_id,payout_provider,payout_reference,approved_at,scheduled_at,paid_at,failed_at,held_reason,failure_reason,created_at")
      .order("created_at", { ascending: false }).limit(250),
    db.from("contractor_payout_batches")
      .select("id,status,payout_provider,external_batch_reference,total_amount_cents,currency,created_by,approved_by,created_at,approved_at,completed_at")
      .order("created_at", { ascending: false }).limit(100),
  ]);
  if (earningsError || batchesError) {
    return NextResponse.json({ error: "Contractor payout records could not be loaded." }, { status: 500 });
  }

  const orderIds = [...new Set((earnings ?? []).map(row => row.order_id))];
  const contractorIds = [...new Set((earnings ?? []).map(row => row.contractor_id))];
  const [{ data: orders, error: ordersError }, { data: contractors, error: contractorsError }, { data: refunds, error: refundsError }] = await Promise.all([
    orderIds.length ? db.from("orders").select("id,order_number,status").in("id", orderIds) : Promise.resolve({ data: [], error: null }),
    contractorIds.length ? db.from("profiles").select("id,full_name").in("id", contractorIds) : Promise.resolve({ data: [], error: null }),
    orderIds.length ? db.from("refund_requests").select("id,order_id,status,requested_amount_cents,stripe_refund_id").in("order_id", orderIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (ordersError || contractorsError || refundsError) {
    return NextResponse.json({ error: "Contractor, order, or refund details could not be loaded." }, { status: 500 });
  }

  const orderById = new Map((orders ?? []).map(row => [row.id, row]));
  const contractorById = new Map((contractors ?? []).map(row => [row.id, row.full_name]));
  const refundsByOrder = new Map<string, Array<{ id: string; status: string; amount_cents: number }>>();
  for (const refund of refunds ?? []) {
    const existing = refundsByOrder.get(refund.order_id) ?? [];
    existing.push({
      id: refund.stripe_refund_id || refund.id,
      status: refund.status,
      amount_cents: refund.requested_amount_cents,
    });
    refundsByOrder.set(refund.order_id, existing);
  }

  return NextResponse.json({
    earnings: (earnings ?? []).map(row => {
      const order = orderById.get(row.order_id);
      return {
        ...row,
        order_number: order?.order_number ?? null,
        order_status: order?.status ?? "unknown",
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

  if (action !== "approve_earning") {
    return NextResponse.json({
      error: "Only earning approval is available here. Washer transfers must be released through Stripe Connect.",
    }, { status: 400 });
  }

  const earningId = String(body?.earningId ?? "");
  if (!uuidPattern.test(earningId)) {
    return NextResponse.json({ error: "A valid earning ID is required." }, { status: 400 });
  }

  const { error } = await db.rpc("wm_approve_contractor_earning", {
    p_earning_id: earningId,
    p_admin_id: auth.user.id,
  });
  if (error) {
    return NextResponse.json({ error: error.message || "The earning could not be approved." }, { status: 409 });
  }
  return NextResponse.json({ success: true, status: "approved" });
}
