import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key?.startsWith("sk_test_")) {
    return NextResponse.json({ error: "Membership checkout is available in test mode only until WashMate approves a production launch." }, { status: 503 });
  }
  const { user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Please sign in to start membership." }, { status: 401 });

  const admin = createAdminClient();
  const { data: existing, error: lookupError } = await admin.from("customer_memberships")
    .select("status,current_period_end").eq("customer_id", user.id).maybeSingle();
  if (lookupError) return NextResponse.json({ error: "We couldn't check your membership. Please try again." }, { status: 500 });
  if (existing && ["trialing", "active"].includes(existing.status) &&
      (!existing.current_period_end || new Date(existing.current_period_end).getTime() > Date.now())) {
    return NextResponse.json({ error: "You already have an active WashMate membership." }, { status: 409 });
  }

  const stripe = new Stripe(key);
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: user.email ?? undefined,
      client_reference_id: user.id,
      metadata: { washmate_customer_id: user.id, membership_plan: "washmate_monthly_299" },
      subscription_data: {
        trial_period_days: 14,
        metadata: { washmate_customer_id: user.id, membership_plan: "washmate_monthly_299" },
      },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: 299,
          recurring: { interval: "month" },
          product_data: { name: "WashMate Membership", description: "10% off the laundry-service portion of eligible WashMate orders." },
        },
      }],
      success_url: `${baseUrl}/membership?status=success`,
      cancel_url: `${baseUrl}/membership?status=cancelled`,
      allow_promotion_codes: false,
    }, { idempotencyKey: `washmate-membership-${user.id}-${Math.floor(Date.now() / 60000)}` });
    if (!session.url) return NextResponse.json({ error: "Stripe did not return a membership checkout link." }, { status: 502 });
    return NextResponse.json({ url: session.url });
  } catch {
    return NextResponse.json({ error: "We couldn't start membership checkout. Please try again." }, { status: 502 });
  }
}
