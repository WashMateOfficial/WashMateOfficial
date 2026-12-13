import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const secret = process.env.STRIPE_SECRET_KEY?.trim();
    if (!secret?.startsWith("sk_test_")) {
      return NextResponse.json({ error: "Washer Stripe access is available in the WashMate test environment only." }, { status: 503 });
    }
    const { user, error } = await createRequestClient(request);
    if (error || !user) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });

    const admin = createAdminClient();
    const { data: application, error: applicationError } = await admin
      .from("washer_applications")
      .select("id,screening_status,authorization_revoked_at,training_video_completed_at,training_quiz_passed_at,stripe_connected_account_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (applicationError || !application) return NextResponse.json({ error: "Washer application not found." }, { status: 404 });
    if (application.screening_status !== "clear" || application.authorization_revoked_at || !application.training_video_completed_at || !application.training_quiz_passed_at) {
      return NextResponse.json({ error: "Complete screening and training before accessing Stripe." }, { status: 403 });
    }
    if (!application.stripe_connected_account_id) return NextResponse.json({ error: "Complete Stripe onboarding first." }, { status: 409 });

    const stripe = new Stripe(secret);
    const account = await stripe.accounts.retrieve(application.stripe_connected_account_id);
    if (!account.details_submitted) return NextResponse.json({ error: "Finish Stripe onboarding before opening your Stripe dashboard." }, { status: 409 });

    const login = await stripe.accounts.createLoginLink(application.stripe_connected_account_id);
    return NextResponse.json({ url: login.url });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    console.error(JSON.stringify({ event: "washer_stripe_dashboard_link_failed", code }));
    return NextResponse.json({ error: "Unable to open your secure Stripe dashboard. Please try again." }, { status: 500 });
  }
}
