import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (process.env.STRIPE_CONNECT_ONBOARDING_ENABLED !== "true" ||
        process.env.STRIPE_ENVIRONMENT !== "sandbox" ||
        !process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_")) {
      return NextResponse.json({ error: "Embedded Stripe onboarding is paused until sandbox onboarding is explicitly enabled." }, { status: 503 });
    }

    const { supabase, user, error: authError } = await createRequestClient(request);
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("role").eq("id", user.id).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.role !== "provider") return NextResponse.json({ error: "Washer access required." }, { status: 403 });

    const db = createAdminClient();
    const { data: connected, error: connectedError } = await db.from("stripe_connected_accounts")
      .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
    if (connectedError) throw connectedError;
    if (!connected?.stripe_account_id) {
      return NextResponse.json({ error: "Start Stripe payout setup before opening onboarding." }, { status: 409 });
    }

    const form = stripeForm({
      account: connected.stripe_account_id,
      "components[account_onboarding][enabled]": true,
      "components[notification_banner][enabled]": true,
      "components[account_management][enabled]": true,
      "components[payments][enabled]": true,
      "components[payouts][enabled]": true,
    });
    const session = await stripeRequest<{ client_secret?: string }>("/v1/account_sessions", {
      method: "POST",
      form,
      idempotencyKey: `washmate-connect-account-session-${user.id}-${crypto.randomUUID()}`,
    });
    if (!session.client_secret) throw new Error("Stripe did not return an embedded account-session client secret.");

    return NextResponse.json({ clientSecret: session.client_secret });
  } catch (error) {
    console.error("WashMate Stripe embedded account session failed:", error);
    return NextResponse.json({ error: "We could not open Stripe payout setup. Please try again later." }, { status: 500 });
  }
}
