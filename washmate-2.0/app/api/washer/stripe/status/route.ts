import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const db = createAdminClient();
  const { data: profile, error: profileError } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profileError) return NextResponse.json({ error: "Washer access could not be verified." }, { status: 503 });
  if (profile?.role !== "provider") return NextResponse.json({ error: "Washer access required." }, { status: 403 });
  const { data: application, error: applicationError } = await db.from("washer_applications")
    .select("application_status").eq("user_id", user.id).maybeSingle();
  if (applicationError) return NextResponse.json({ error: "Washer application status could not be verified." }, { status: 503 });
  if (application?.application_status !== "approved") {
    return NextResponse.json({ error: "Your washer application must be approved before viewing payout setup." }, { status: 403 });
  }
  const { data: connected, error } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id,account_status,transfers_status,last_synced_at")
    .eq("provider_id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Stripe payout status could not be loaded." }, { status: 500 });
  if (!connected) return NextResponse.json({ connected: false, transfersEnabled: false });
  try {
    const account = await stripeRequest<{
      id: string;
      requirements?: { entries?: Array<{
        id?: string;
        status?: string;
        awaiting_action_from?: string;
        minimum_deadline?: { status?: string };
      }> };
      configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: {
        status?: string;
        status_details?: { code?: string };
      } } } } };
    }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient&include%5B%5D=requirements`, {
      apiVersion: STRIPE_V2_API_VERSION,
    });
    const transferStatus = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "pending";
    const accountStatus = transferStatus === "active" ? "active" : "onboarding_required";
    const requirementEntries = account.requirements?.entries ?? [];
    const currentlyDue = requirementEntries
      .filter((entry) => ["currently_due", "past_due"].includes(entry.minimum_deadline?.status ?? entry.status ?? "")
        || entry.awaiting_action_from === "account")
      .map((entry) => entry.id ?? "required_information");
    const pastDue = requirementEntries
      .filter((entry) => entry.minimum_deadline?.status === "past_due" || entry.status === "past_due")
      .map((entry) => entry.id ?? "required_information");
    const disabledReason = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status_details?.code ?? null;
    const { error: updateError } = await db.from("stripe_connected_accounts").update({
      account_status: accountStatus,
      transfers_status: transferStatus,
      requirements_currently_due: currentlyDue,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("provider_id", user.id);
    if (updateError) throw updateError;
    return NextResponse.json({
      connected: true,
      accountStatus,
      transfersStatus: transferStatus,
      transfersEnabled: transferStatus === "active",
      currentlyDue,
      pastDue,
      disabledReason,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (caught) {
    return NextResponse.json({ error: caught instanceof Error ? caught.message : "Stripe account status could not be retrieved." }, { status: 503 });
  }
}
