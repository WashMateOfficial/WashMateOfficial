import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function stripeClient() {
  const secret = process.env.STRIPE_SECRET_KEY?.trim();
  // This endpoint is deliberately test-mode only until WashMate separately
  // approves production Connect activation.
  if (!secret?.startsWith("sk_test_")) {
    throw new Error("WASHMATE_TEST_STRIPE_KEY_REQUIRED");
  }
  return new Stripe(secret);
}

async function getApplication(request: Request) {
  const { user, error } = await createRequestClient(request);
  if (error || !user) {
    return { response: NextResponse.json({ error: "Please sign in to continue." }, { status: 401 }) };
  }
  const admin = createAdminClient();
  const { data: application, error: applicationError } = await admin
    .from("washer_applications")
    .select("id,user_id,screening_status,authorization_revoked_at,training_video_completed_at,training_quiz_passed_at,stripe_connected_account_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (applicationError || !application) {
    return { response: NextResponse.json({ error: "Washer application not found." }, { status: 404 }) };
  }
  if (
    application.screening_status !== "clear" ||
    application.authorization_revoked_at ||
    !application.training_video_completed_at ||
    !application.training_quiz_passed_at
  ) {
    return { response: NextResponse.json({ error: "Complete screening and training before starting Stripe onboarding." }, { status: 403 }) };
  }
  return { user, admin, application };
}

export async function POST(request: Request) {
  try {
    const context = await getApplication(request);
    if (context.response) return context.response;
    const { user, admin, application } = context;
    const stripe = stripeClient();
    let accountId = application.stripe_connected_account_id as string | null;

    if (!accountId) {
      const account = await stripe.accounts.create({
        country: "US",
        email: user.email ?? undefined,
        business_type: "individual",
        capabilities: { transfers: { requested: true } },
        controller: {
          fees: { payer: "application" },
          losses: { payments: "application" },
          requirement_collection: "stripe",
          stripe_dashboard: { type: "express" },
        },
        metadata: {
          washmate_application_id: String(application.id),
          washmate_user_id: user.id,
          platform: "WashMate",
        },
      }, { idempotencyKey: `washmate-connect-${application.id}` });
      accountId = account.id;
      const { error } = await admin.from("washer_applications")
        .update({ stripe_connected_account_id: accountId, stripe_connect_status: "onboarding" })
        .eq("id", application.id);
      if (error) {
        // The idempotency key makes a retry safe if the account was created but
        // the database write failed. Do not delete a connected account here.
        throw new Error("WASHMATE_CONNECT_ACCOUNT_SAVE_FAILED");
      }
    }

    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      collection_options: { fields: "eventually_due" },
      refresh_url: `${baseUrl}/washer/training?stripe=refresh`,
      return_url: `${baseUrl}/washer/training?stripe=return`,
    });
    return NextResponse.json({ url: link.url });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    const status = code === "WASHMATE_TEST_STRIPE_KEY_REQUIRED" ? 503 : 500;
    console.error(JSON.stringify({ event: "washer_stripe_onboarding_failed", code }));
    return NextResponse.json({
      error: status === 503
        ? "Washer payouts are not connected to the WashMate test Stripe account yet."
        : "We couldn't start secure Stripe onboarding. Please try again or contact WashMate support.",
    }, { status });
  }
}

export async function GET(request: Request) {
  try {
    const context = await getApplication(request);
    if (context.response) return context.response;
    const { admin, application } = context;
    if (!application.stripe_connected_account_id) {
      return NextResponse.json({ connected: false, status: "not_started" });
    }
    const stripe = stripeClient();
    const account = await stripe.accounts.retrieve(application.stripe_connected_account_id);
    const transfersStatus = account.capabilities?.transfers ?? "inactive";
    const ready = account.details_submitted && account.payouts_enabled && transfersStatus === "active";
    const status = ready ? "ready" : account.details_submitted ? "review" : "onboarding";
    await admin.from("washer_applications").update({
      stripe_connect_status: status,
      stripe_connect_details_submitted: Boolean(account.details_submitted),
      stripe_connect_payouts_enabled: Boolean(account.payouts_enabled),
      stripe_connect_synced_at: new Date().toISOString(),
    }).eq("id", application.id);
    return NextResponse.json({
      connected: true,
      status,
      detailsSubmitted: Boolean(account.details_submitted),
      payoutsEnabled: Boolean(account.payouts_enabled),
      transfersEnabled: transfersStatus === "active",
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    const status = code === "WASHMATE_TEST_STRIPE_KEY_REQUIRED" ? 503 : 500;
    console.error(JSON.stringify({ event: "washer_stripe_status_failed", code }));
    return NextResponse.json({ error: "Unable to check Stripe onboarding status." }, { status });
  }
}
