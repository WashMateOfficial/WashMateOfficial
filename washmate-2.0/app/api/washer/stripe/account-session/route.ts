import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function createWasherAccountLink(request: Request) {
  if (process.env.STRIPE_CONNECT_ONBOARDING_ENABLED !== "true") {
    throw new Error("Stripe Connect onboarding is paused until the WashMate platform owner enables sandbox onboarding.");
  }
  const { user, error: authError } = await createRequestClient(request);
  if (authError || !user) throw new Error("Sign in to set up washer payouts.");
  const db = createAdminClient();
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("role,full_name").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "provider") throw new Error("Approved washer access is required.");
  const { data: application, error: applicationError } = await db.from("washer_applications")
    .select("application_status").eq("user_id", user.id).maybeSingle();
  if (applicationError) throw applicationError;
  if (application?.application_status !== "approved") {
    throw new Error("Your washer application must be approved before connecting payouts.");
  }

  const { data: existingConnected, error: lookupError } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
  if (lookupError) throw lookupError;
  let connected = existingConnected;

  if (!connected) {
    const account = await stripeRequest<{ id: string }>("/v2/core/accounts", {
      method: "POST",
      apiVersion: STRIPE_V2_API_VERSION,
      json: {
        contact_email: user.email,
        display_name: String(profile.full_name ?? "WashMate Washer").slice(0, 120),
        identity: { country: "US", entity_type: "individual" },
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
      transfers_status: "pending",
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: "provider_id" });
    if (insertError) throw insertError;
    connected = { stripe_account_id: account.id };
  }

  const baseUrl = new URL(request.url).origin;
  const accountLink = await stripeRequest<{ url?: string }>("/v2/core/account_links", {
    method: "POST",
    apiVersion: STRIPE_V2_API_VERSION,
    json: {
      account: connected.stripe_account_id,
      use_case: {
        type: "account_onboarding",
        account_onboarding: {
          refresh_url: `${baseUrl}/api/washer/stripe/account-session?refresh=1`,
          return_url: `${baseUrl}/account?stripe_onboarding=returned`,
          collection_options: { fields: "eventually_due" },
        },
      },
    },
    idempotencyKey: `washmate-connect-onboarding-link-${user.id}-${randomUUID()}`,
  });
  if (!accountLink.url) throw new Error("Stripe did not return a hosted onboarding link.");
  return accountLink.url;
}

export async function POST(request: Request) {
  try {
    const url = await createWasherAccountLink(request);
    return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("WashMate Stripe Connect onboarding link failed:", error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Stripe onboarding could not be started.",
    }, { status: 503 });
  }
}

export async function GET(request: Request) {
  try {
    const url = await createWasherAccountLink(request);
    return NextResponse.redirect(url, { status: 303 });
  } catch (error) {
    console.error("WashMate Stripe Connect onboarding refresh failed:", error);
    const baseUrl = new URL(request.url).origin;
    const message = error instanceof Error ? error.message : "Stripe onboarding could not be refreshed.";
    const destination = new URL("/account", baseUrl);
    destination.searchParams.set("stripe_onboarding", "error");
    destination.searchParams.set("message", message.slice(0, 180));
    return NextResponse.redirect(destination, { status: 303 });
  }
}
