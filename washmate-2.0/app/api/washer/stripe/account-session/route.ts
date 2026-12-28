import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function createOnboardingLink(request: Request) {
  if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
    throw new Error("Stripe Connect staging is paused until the WashMate platform owner accepts the Connect loss-liability terms in the Stripe sandbox Dashboard.");
  }
  const { user, error: authError } = await createRequestClient(request);
  if (authError || !user) throw new Error("Sign in to set up washer payouts.");

  const db = createAdminClient();
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("role,full_name").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "provider") throw new Error("Approved washer access is required.");

  const { data: existingConnected, error: lookupError } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
  if (lookupError) throw lookupError;
  let connected = existingConnected;

  if (!connected) {
    const account = await stripeRequest<{ id: string; configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } } }>("/v2/core/accounts", {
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

  const baseUrl = new URL(request.url).origin;
  const refreshUrl = new URL("/api/washer/stripe/account-session?refresh=1", baseUrl).toString();
  const returnUrl = new URL("/washer/payouts?stripe_onboarding=returned", baseUrl).toString();

  // Accounts v2 Account Sessions are private preview. Use the generally
  // available Accounts v2 hosted onboarding Account Link for this staging flow.
  const link = await stripeRequest<{ url?: string }>("/v2/core/account_links", {
    method: "POST",
    apiVersion: STRIPE_V2_API_VERSION,
    json: {
      account: connected.stripe_account_id,
      use_case: {
        type: "account_onboarding",
        account_onboarding: {
          refresh_url: refreshUrl,
          return_url: returnUrl,
          collection_options: { fields: "eventually_due" },
        },
      },
    },
    idempotencyKey: `washmate-onboarding-link-${user.id}-${randomUUID()}`,
  });
  if (!link.url) throw new Error("Stripe did not return a secure onboarding link.");
  return link.url;
}

export async function POST(request: Request) {
  try {
    const url = await createOnboardingLink(request);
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
    const url = await createOnboardingLink(request);
    return NextResponse.redirect(url, 303);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Stripe onboarding could not be started.";
    return NextResponse.redirect(new URL(`/washer/stripe-onboarding?stripe_onboarding=unavailable&reason=${encodeURIComponent(message)}`, request.url), 303);
  }
}
