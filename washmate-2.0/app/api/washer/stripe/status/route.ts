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
  const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "provider") return NextResponse.json({ error: "Washer access required." }, { status: 403 });
  const { data: connected, error } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id,account_status,transfers_status,last_synced_at")
    .eq("provider_id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Stripe payout status could not be loaded." }, { status: 500 });
  if (!connected) return NextResponse.json({ connected: false, transfersEnabled: false });
  try {
    const account = await stripeRequest<{
      id: string;
      requirements?: { currently_due?: string[]; past_due?: string[]; disabled_reason?: string | null };
      configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } };
    }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient&include%5B%5D=requirements`, {
      apiVersion: STRIPE_V2_API_VERSION,
    });
    const transferStatus = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "pending";
    const accountStatus = transferStatus === "active" ? "active" : "onboarding_required";
    await db.from("stripe_connected_accounts").update({
      account_status: accountStatus,
      transfers_status: transferStatus,
      requirements_currently_due: account.requirements?.currently_due ?? [],
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("provider_id", user.id);
    return NextResponse.json({
      connected: true,
      accountStatus,
      transfersStatus: transferStatus,
      transfersEnabled: transferStatus === "active",
      currentlyDue: account.requirements?.currently_due ?? [],
      pastDue: account.requirements?.past_due ?? [],
      disabledReason: account.requirements?.disabled_reason ?? null,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (caught) {
    return NextResponse.json({ error: caught instanceof Error ? caught.message : "Stripe account status could not be retrieved." }, { status: 503 });
  }
}
