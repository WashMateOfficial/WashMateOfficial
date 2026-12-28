import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const db = createAdminClient();
  const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "provider") return NextResponse.json({ error: "Approved washer access is required." }, { status: 403 });
  const { data: connected, error } = await db.from("stripe_connected_accounts")
    .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
  if (error || !connected) return NextResponse.json({ error: "Complete Stripe payout onboarding first." }, { status: 409 });
  const account = await stripeRequest<{
    configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } };
  }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient`, { apiVersion: STRIPE_V2_API_VERSION });
  if (account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status !== "active") {
    return NextResponse.json({ error: "Stripe has not enabled transfers for this washer account yet." }, { status: 409 });
  }
  const link = await stripeRequest<{ url?: string }>(`/v1/accounts/${connected.stripe_account_id}/login_links`, {
    method: "POST",
    form: stripeForm({}),
    idempotencyKey: `washmate-express-login-${user.id}-${Math.floor(Date.now() / 60000)}`,
  });
  if (!link.url) return NextResponse.json({ error: "Stripe did not return an Express dashboard link." }, { status: 502 });
  return NextResponse.json({ url: link.url }, { headers: { "Cache-Control": "no-store" } });
}
