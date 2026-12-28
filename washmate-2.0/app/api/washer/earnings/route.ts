import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type JoinedOrder = { order_number: number; status: string; customer_id: string };

function getJoinedOrder(value: unknown): JoinedOrder | null {
  const order = Array.isArray(value) ? value[0] : value;
  if (!order || typeof order !== "object") return null;
  return order as JoinedOrder;
}

export async function GET(request: Request) {
  const { supabase, user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "provider") return NextResponse.json({ error: "Washer access required." }, { status: 403 });

  const admin = createAdminClient();
  const { data: earnings, error } = await admin.from("contractor_earnings")
    .select("id,order_id,amount_cents,status,pricing_version,payout_reference,approved_at,scheduled_at,paid_at,held_reason,created_at,orders!inner(order_number,status,customer_id)")
    .eq("contractor_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return NextResponse.json({ error: "Contractor earnings could not be loaded." }, { status: 500 });

  const customerIds = [...new Set((earnings ?? [])
    .map((earning) => getJoinedOrder(earning.orders)?.customer_id)
    .filter((id): id is string => Boolean(id)))];

  const { data: customers, error: customerError } = customerIds.length
    ? await admin.from("profiles").select("id,full_name").in("id", customerIds)
    : { data: [], error: null };
  if (customerError) return NextResponse.json({ error: "Customer labels could not be loaded." }, { status: 500 });

  const customerById = new Map((customers ?? []).map((customer) => [customer.id, customer.full_name]));
  const rows = (earnings ?? []).map((earning) => {
    const order = getJoinedOrder(earning.orders);
    const name = String(customerById.get(order?.customer_id ?? "") ?? "").trim().split(/\s+/).filter(Boolean);
    const customerLabel = !name.length ? "Customer" : name.length > 1 ? `${name[0]} ${name[name.length - 1][0].toUpperCase()}.` : name[0];
    return {
      earningId: earning.id,
      orderId: earning.order_id,
      orderNumber: order?.order_number ?? null,
      orderStatus: order?.status ?? "unknown",
      customerLabel,
      amountCents: earning.amount_cents,
      status: earning.status,
      pricingVersion: earning.pricing_version,
      payoutReference: earning.payout_reference,
      approvedAt: earning.approved_at,
      scheduledAt: earning.scheduled_at,
      paidAt: earning.paid_at,
      heldReason: earning.held_reason,
      createdAt: earning.created_at,
    };
  });

  return NextResponse.json({
    earnings: rows,
    totals: {
      pendingCents: rows.filter((row) => row.status === "pending").reduce((sum, row) => sum + row.amountCents, 0),
      approvedCents: rows.filter((row) => row.status === "approved" || row.status === "scheduled").reduce((sum, row) => sum + row.amountCents, 0),
      paidCents: rows.filter((row) => row.status === "paid").reduce((sum, row) => sum + row.amountCents, 0),
      heldCents: rows.filter((row) => row.status === "held").reduce((sum, row) => sum + row.amountCents, 0),
    },
  });
}
