import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ThinStripeEvent = {
  id?: string;
  object?: string;
  type?: string;
  livemode?: boolean;
  related_object?: { id?: string; type?: string; url?: string };
};

function verifyThinEventSignature(rawBody: string, signature: string, secrets: string[]) {
  const parts = signature.split(",").map((part) => part.trim().split("="));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  const timestampSeconds = Number(timestamp);
  if (!timestamp || !/^[0-9]+$/.test(timestamp) || !Number.isSafeInteger(timestampSeconds)
    || !signatures.length || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;
  return secrets.some((secret) => {
    const expected = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest("hex");
    return signatures.some((candidate) => {
      try {
        const left = Buffer.from(expected, "hex");
        const right = Buffer.from(candidate, "hex");
        return left.length === right.length && timingSafeEqual(left, right);
      } catch {
        return false;
      }
    });
  });
}

export async function POST(request: Request) {
  const secrets = [
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim(),
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET_PREVIOUS?.trim(),
  ].filter((value): value is string => Boolean(value?.startsWith("whsec_")));
  if (process.env.STRIPE_ENVIRONMENT !== "sandbox" || secrets.length === 0) {
    return NextResponse.json({ error: "Stripe Connect sandbox webhook is not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature") ?? "";
  if (!verifyThinEventSignature(rawBody, signature, secrets)) {
    return NextResponse.json({ error: "Invalid Stripe Connect webhook signature." }, { status: 400 });
  }

  let event: ThinStripeEvent;
  try {
    event = JSON.parse(rawBody) as ThinStripeEvent;
  } catch {
    return NextResponse.json({ error: "Invalid Stripe Connect webhook payload." }, { status: 400 });
  }

  if (!event.id || event.object !== "v2.core.event" || event.livemode !== false) {
    return NextResponse.json({ error: "Only verified Stripe sandbox thin events are accepted." }, { status: 400 });
  }

  const accountId = event.related_object?.id;
  const supportedEvent = event.type === "v2.core.account[configuration.recipient].capability_status_updated"
    || event.type === "v2.core.account[requirements].updated"
    || event.type === "v2.core.account.closed";
  if (!supportedEvent || !accountId?.startsWith("acct_")) {
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    const db = createAdminClient();
    const { data: connected, error: lookupError } = await db.from("stripe_connected_accounts")
      .select("provider_id,stripe_account_id")
      .eq("stripe_account_id", accountId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!connected) return NextResponse.json({ received: true, ignored: true });

    if (event.type === "v2.core.account.closed") {
      const { error } = await db.from("stripe_connected_accounts").update({
        account_status: "closed",
        transfers_status: "inactive",
        requirements_currently_due: [],
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("provider_id", connected.provider_id);
      if (error) throw error;
      return NextResponse.json({ received: true });
    }

    const account = await stripeRequest<{
      id: string;
      requirements?: { entries?: Array<{
        id?: string;
        status?: string;
        awaiting_action_from?: string;
        minimum_deadline?: { status?: string };
      }> };
      configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: {
        status?: string;
        status_details?: { code?: string };
      } } } } };
    }>(`/v2/core/accounts/${encodeURIComponent(accountId)}?include%5B%5D=configuration.recipient&include%5B%5D=requirements`, {
      apiVersion: STRIPE_V2_API_VERSION,
    });
    const transferCapability = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers;
    const transferStatus = transferCapability?.status ?? "pending";
    const requirementEntries = account.requirements?.entries ?? [];
    const currentlyDue = requirementEntries
      .filter((entry) => ["currently_due", "past_due"].includes(entry.minimum_deadline?.status ?? entry.status ?? "")
        || entry.awaiting_action_from === "account")
      .map((entry) => entry.id ?? "required_information");
    const { error: updateError } = await db.from("stripe_connected_accounts").update({
      account_status: transferStatus === "active" ? "active" : "onboarding_required",
      transfers_status: transferStatus,
      requirements_currently_due: currentlyDue,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("provider_id", connected.provider_id);
    if (updateError) throw updateError;

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("WashMate Stripe Connect webhook processing failed:", error);
    return NextResponse.json({ error: "Stripe Connect webhook processing failed; Stripe may retry." }, { status: 500 });
  }
}
