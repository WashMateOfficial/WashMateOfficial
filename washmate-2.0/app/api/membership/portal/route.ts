import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key?.startsWith("sk_test_")) return NextResponse.json({ error: "Membership management is available in test mode only." }, { status: 503 });
  const { user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Please sign in to manage membership." }, { status: 401 });
  const admin = createAdminClient();
  const { data: membership, error: lookupError } = await admin.from("customer_memberships")
    .select("stripe_customer_id").eq("customer_id", user.id).maybeSingle();
  if (lookupError || !membership?.stripe_customer_id) return NextResponse.json({ error: "No Stripe membership account was found." }, { status: 404 });
  try {
    const stripe = new Stripe(key);
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const portal = await stripe.billingPortal.sessions.create({ customer: membership.stripe_customer_id, return_url: `${baseUrl}/membership` });
    return NextResponse.json({ url: portal.url });
  } catch {
    return NextResponse.json({ error: "We couldn't open membership management. Please try again." }, { status: 502 });
  }
}
