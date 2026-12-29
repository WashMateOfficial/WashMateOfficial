import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function createDashboardLink(request: Request, userId: string) {
  const db = createAdminClient();
  const { data: profile, error: profileError } = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profileError || profile?.role !== "provider") {
    throw new Error("Approved washer access is required.");
  }
  const { data: application, error: applicationError } = await db.from("washer_applications")
    .select("application_status").eq("user_id", userId).maybeSingle();
  if (applicationError) throw applicationError;
  if (application?.application_status !== "approved") {
    throw new Error("Your washer application must be approved before managing payouts.");
  }
  const { data: connected, error: connectedError } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id").eq("provider_id", userId).maybeSingle();
  if (connectedError || !connected) throw new Error("Complete Stripe payout onboarding first.");

  const account = await stripeRequest<{
    configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } };
  }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient`, {
    apiVersion: STRIPE_V2_API_VERSION,
  });
  if (account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status !== "active") {
    throw new Error("Stripe has not enabled transfers for this washer account yet.");
  }

  const baseUrl = new URL(request.url).origin;
  const refreshUrl = new URL("/api/washer/stripe/dashboard-link?refresh=1", baseUrl).toString();
  const returnUrl = new URL("/washer/payouts?stripe_dashboard=returned", baseUrl).toString();
  // Express-dashboard recipient accounts use account_onboarding links for
  // outstanding or newly required information; account_update is not supported
  // for accounts with Stripe-hosted Dashboard access.
  const link = await stripeRequest<{ url?: string }>("/v2/core/account_links", {
    method: "POST",
    json: {
      account: connected.stripe_account_id,
      use_case: {
        type: "account_onboarding",
        account_onboarding: {
          refresh_url: refreshUrl,
          return_url: returnUrl,
          collection_options: { fields: "currently_due" },
        },
      },
    },
    apiVersion: STRIPE_V2_API_VERSION,
    idempotencyKey: `washmate-payout-account-onboarding-${userId}-${randomUUID()}`,
  });
  if (!link.url) throw new Error("Stripe did not return an account update link.");
  return link.url;
}

export async function POST(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (process.env.STRIPE_CONNECT_ONBOARDING_ENABLED !== "true") {
    return NextResponse.json({ error: "Stripe Connect onboarding is paused until sandbox onboarding is explicitly enabled." }, { status: 503 });
  }
  try {
    const url = await createDashboardLink(request, user.id);
    return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
  } catch (caught) {
    return NextResponse.json({ error: caught instanceof Error ? caught.message : "Stripe dashboard is unavailable." }, { status: 409 });
  }
}

export async function GET(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.redirect(new URL("/auth?mode=signin&next=%2Fwasher%2Fpayouts", request.url));
  if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
    return NextResponse.redirect(new URL("/washer/payouts?stripe_dashboard=unavailable", request.url), 303);
  }
  try {
    const url = await createDashboardLink(request, user.id);
    return NextResponse.redirect(url, 303);
  } catch {
    return NextResponse.redirect(new URL("/washer/payouts?stripe_dashboard=unavailable", request.url), 303);
  }
}
