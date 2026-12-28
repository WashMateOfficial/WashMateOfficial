import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
      return NextResponse.json({ error: "Stripe Connect staging is paused until the WashMate platform owner accepts the Connect loss-liability terms in the Stripe sandbox Dashboard." }, { status: 503 });
    }
    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
    if (!publishableKey?.startsWith("pk_test_")) {
      return NextResponse.json({ error: "WashMate staging Stripe publishable key is not configured." }, { status: 503 });
    }
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return NextResponse.json({ error: "Sign in to set up washer payouts." }, { status: 401 });
    const db = createAdminClient();
    const { data: profile, error: profileError } = await db.from("profiles").select("role,full_name").eq("id", user.id).maybeSingle();
    if (profileError || profile?.role !== "provider") return NextResponse.json({ error: "Approved washer access is required." }, { status: 403 });

    const { data: existingConnected, error: lookupError } = await db.from("stripe_connected_accounts")
      .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
    if (lookupError) throw lookupError;
    let connected = existingConnected;

    if (!connected) {
      const account = await stripeRequest<{
        id: string;
        configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } };
      }>("/v2/core/accounts", {
        method: "POST",
        apiVersion: STRIPE_V2_API_VERSION,
        json: {
          contact_email: user.email,
          display_name: String(profile.full_name ?? "WashMate Washer").slice(0, 120),
          identity: { country: "us", entity_type: "individual" },
          dashboard: "express",
          defaults: { currency: "usd", responsibilities: { fees_collector: "application", losses_collector: "application" } },
          configuration: {
            recipient: {
              capabilities: { stripe_balance: { stripe_transfers: { requested: true } } },
            },
          },
        },
        idempotencyKey: `washmate-connect-account-${user.id}`,
      });
      if (!account.id) throw new Error("Stripe did not return a connected account ID.");
      const { error: insertError } = await db.from("stripe_connected_accounts").upsert({
        provider_id: user.id,
        stripe_account_id: account.id,
        account_status: "onboarding_required",
        transfers_status: account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "pending",
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: "provider_id" });
      if (insertError) throw insertError;
      connected = { stripe_account_id: account.id };
    }

    const session = await stripeRequest<{ client_secret?: string }>("/v1/account_sessions", {
      method: "POST",
      form: stripeForm({
        account: connected.stripe_account_id,
        "components[account_onboarding][enabled]": true,
        "components[account_management][enabled]": true,
        "components[account_management][features][external_account_collection]": true,
        "components[notification_banner][enabled]": true,
      }),
      idempotencyKey: `washmate-onboarding-session-${user.id}-${Math.floor(Date.now() / 60000)}`,
    });
    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
    if (!publishableKey?.startsWith("pk_test_")) throw new Error("WashMate staging Stripe publishable key is not configured.");
    if (!session.client_secret) throw new Error("Stripe did not return an onboarding session secret.");
    return NextResponse.json({ clientSecret: session.client_secret, publishableKey }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("WashMate Stripe Connect onboarding session failed:", error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Stripe onboarding could not be started.",
    }, { status: 503 });
  }
}
