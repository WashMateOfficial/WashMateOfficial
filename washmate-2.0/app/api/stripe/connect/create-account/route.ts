import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (process.env.STRIPE_CONNECT_ENABLED !== "true" ||
        process.env.STRIPE_ENVIRONMENT !== "sandbox" ||
        !process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_") ||
        !process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim().startsWith("whsec_")) {
      return NextResponse.json({ error: "Washer Stripe onboarding is paused until sandbox Connect is explicitly enabled and its webhook is configured." }, { status: 503 });
    }

    const { supabase, user, error: authError } = await createRequestClient(request);
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (!user.email || !user.email_confirmed_at) {
      return NextResponse.json({ error: "Verify the email address on your WashMate account before connecting payouts." }, { status: 409 });
    }

    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("role,full_name").eq("id", user.id).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.role !== "provider") {
      return NextResponse.json({ error: "Only an approved WashMate washer can connect a payout account." }, { status: 403 });
    }

    const { data: application, error: applicationError } = await supabase.from("washer_applications")
      .select("first_name,last_name,email,application_status").eq("user_id", user.id).maybeSingle();
    if (applicationError) throw applicationError;
    if (!application || application.application_status !== "approved") {
      return NextResponse.json({ error: "Your washer application must be approved before connecting payouts." }, { status: 403 });
    }
    if (String(application.email ?? "").toLowerCase() !== user.email.toLowerCase()) {
      return NextResponse.json({ error: "Your verified WashMate email must match your approved washer application." }, { status: 409 });
    }

    const db = createAdminClient();
    const { data: existing, error: existingError } = await db.from("stripe_connected_accounts")
      .select("stripe_account_id,account_status,transfers_status,requirements_currently_due")
      .eq("provider_id", user.id).maybeSingle();
    if (existingError) throw existingError;
    if (existing?.stripe_account_id) {
      return NextResponse.json({
        connected: true,
        accountStatus: existing.account_status,
        transfersStatus: existing.transfers_status,
        requirementsCurrentlyDue: existing.requirements_currently_due ?? [],
      });
    }

    const displayName = [application.first_name, application.last_name].filter(Boolean).join(" ").trim()
      || profile.full_name || "WashMate Washer";
    const account = await stripeRequest<{ id: string; configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } }; requirements?: { entries?: Array<{ id?: string; status?: string }> } }>(
      "/v2/core/accounts",
      {
        method: "POST",
        apiVersion: STRIPE_V2_API_VERSION,
        idempotencyKey: `washmate-connect-account-${user.id}`,
        json: {
          contact_email: user.email,
          display_name: displayName,
          dashboard: "express",
          identity: { country: "us", entity_type: "individual" },
          configuration: {
            recipient: {
              capabilities: {
                stripe_balance: { stripe_transfers: { requested: true } },
              },
            },
          },
          defaults: {
            currency: "usd",
            responsibilities: {
              fees_collector: "application",
              losses_collector: "application",
            },
          },
        },
      },
    );
    if (!account.id?.startsWith("acct_")) throw new Error("Stripe did not return a valid connected account ID.");

    const transferStatus = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "pending";
    const currentlyDue = (account.requirements?.entries ?? [])
      .filter(entry => ["currently_due", "past_due"].includes(entry.status ?? ""))
      .map(entry => entry.id ?? "required_information");

    const { error: saveError } = await db.from("stripe_connected_accounts").upsert({
      provider_id: user.id,
      stripe_account_id: account.id,
      account_status: transferStatus === "active" ? "active" : "onboarding_required",
      transfers_status: transferStatus,
      requirements_currently_due: currentlyDue,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: "provider_id" });
    if (saveError) throw saveError;

    return NextResponse.json({
      connected: true,
      accountStatus: transferStatus === "active" ? "active" : "onboarding_required",
      transfersStatus: transferStatus,
      requirementsCurrentlyDue: currentlyDue,
    });
  } catch (error) {
    console.error("WashMate Stripe connected-account creation failed:", error);
    return NextResponse.json({ error: "We could not start Stripe payout setup. Please try again later." }, { status: 500 });
  }
}
