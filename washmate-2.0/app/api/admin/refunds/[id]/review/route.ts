import { NextResponse } from "next/server";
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
  const body = await request.json();
  const decision = body.decision === "approve" ? "approved" : body.decision === "reject" ? "rejected" : null;
  const notes = String(body.notes ?? "").trim().slice(0, 2000);
  if (!decision) return NextResponse.json({ error: "Choose approve or reject." }, { status: 400 });
  const { data: refund, error } = await admin.from("refund_requests").update({
    status: decision, reviewed_by: user.id, reviewed_at: new Date().toISOString(),
    review_notes: notes || null, updated_at: new Date().toISOString(),
  }).eq("id", id).eq("status", "pending_review")
    .select("id,ticket_id,status,requested_amount_cents").maybeSingle();
  if (error) return NextResponse.json({ error: "Could not update the refund review." }, { status: 500 });
  if (!refund) return NextResponse.json({ error: "This refund is no longer awaiting review." }, { status: 409 });
  if (decision === "approved") {
    const { error: holdError } = await admin.from("contractor_earnings").update({
      status: "held",
      held_reason: "Customer refund approved for review; staff reconciliation required before contractor payout.",
      updated_at: new Date().toISOString(),
    }).eq("order_id", (await admin.from("refund_requests").select("order_id").eq("id", refund.id).single()).data?.order_id ?? "")
      .in("status", ["pending", "approved", "scheduled"]);
    if (holdError) return NextResponse.json({ error: "Refund was approved, but the contractor earning could not be placed on hold. Staff review is required." }, { status: 500 });
  }
  await admin.from("support_messages").insert({
    ticket_id: refund.ticket_id, sender_type: "admin", sender_id: user.id,
    body: decision === "approved"
      ? "WashMate staff reviewed and approved this refund request. It has not been issued yet; staff must separately process it."
      : "WashMate staff reviewed this refund request and did not approve it.",
    is_internal: false, metadata: { refund_request_id: refund.id, decision, notes },
  });
  return NextResponse.json({ success: true, status: refund.status });
}
