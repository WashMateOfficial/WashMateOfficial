import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, stripeForm, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type StripeTransfer = { id: string };
type StripeAccount = {
  configuration?: {
    recipient?: {
      capabilities?: {
        stripe_balance?: {
          stripe_transfers?: { status?: string };
        };
      };
    };
  };
};
type StripeDisputeList = { data?: Array<{ id: string; status?: string }> };

async function authorize(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") {
    return { response: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  }
  return { user };
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if ("response" in auth) return auth.response;

  if (process.env.STRIPE_ENVIRONMENT !== "sandbox" ||
      !process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_")) {
    return NextResponse.json({ error: "Washer transfers are restricted to the configured Stripe sandbox until launch approval." }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const earningId = String(body?.earningId ?? "");
  if (!uuidPattern.test(earningId)) {
    return NextResponse.json({ error: "A valid earning ID is required." }, { status: 400 });
  }

  const db = createAdminClient();
  try {
    const { data: earning, error: earningError } = await db.from("contractor_earnings")
      .select("id,order_id,contractor_id,amount_cents,currency,status,stripe_transfer_id,paid_at")
      .eq("id", earningId).maybeSingle();
    if (earningError) throw earningError;
    if (!earning) return NextResponse.json({ error: "Washer earning not found." }, { status: 404 });
    if (earning.stripe_transfer_id) {
      const { error: existingEventError } = await db.from("contractor_earning_events").insert({
        earning_id: earning.id,
        actor_id: auth.user.id,
        event_type: "stripe_transfer_created",
        from_status: "approved",
        to_status: "paid",
        amount_cents: earning.amount_cents,
        reason: "Washer transfer release confirmed by idempotent retry.",
        provider_reference: earning.stripe_transfer_id,
        idempotency_key: `washmate-stripe-transfer-created-${earning.id}`,
        metadata: { retry_reconciled: true },
      });
      if (existingEventError && existingEventError.code !== "23505") throw existingEventError;
      return NextResponse.json({ success: true, alreadyReleased: true, transferId: earning.stripe_transfer_id, status: earning.status });
    }
    if (earning.status !== "approved" || !Number.isInteger(earning.amount_cents) || earning.amount_cents <= 0) {
      return NextResponse.json({ error: "Only approved, positive washer earnings can be transferred." }, { status: 409 });
    }

    const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: connected, error: connectedError }, { data: refunds, error: refundsError }] = await Promise.all([
      db.from("orders").select("id,order_number,status,is_test,provider_id,customer_id").eq("id", earning.order_id).maybeSingle(),
      db.from("payments").select("id,status,payment_provider,amount_cents,currency,stripe_charge_id,stripe_transfer_group,is_test,provider_id,customer_id").eq("order_id", earning.order_id).eq("payment_provider", "stripe").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      db.from("stripe_connected_accounts").select("stripe_account_id,account_status,transfers_status").eq("provider_id", earning.contractor_id).maybeSingle(),
      db.from("refund_requests").select("id,status").eq("order_id", earning.order_id).in("status", ["pending_review", "approved", "processing", "succeeded"]),
    ]);
    if (orderError || paymentError || connectedError || refundsError) throw orderError ?? paymentError ?? connectedError ?? refundsError;
    if (!order || order.status !== "delivered" || order.is_test || order.provider_id !== earning.contractor_id) {
      return NextResponse.json({ error: "The order must be a delivered production order assigned to this washer." }, { status: 409 });
    }
    if (!payment || payment.status !== "succeeded" || payment.is_test ||
        payment.customer_id !== order.customer_id || payment.provider_id !== earning.contractor_id ||
        payment.currency.toLowerCase() !== "usd") {
      return NextResponse.json({ error: "A matching, successful production Stripe payment is required." }, { status: 409 });
    }
    if ((refunds ?? []).length > 0) {
      return NextResponse.json({ error: "An open or completed refund request blocks washer transfer release." }, { status: 409 });
    }
    if (!connected?.stripe_account_id || connected.account_status !== "active" || connected.transfers_status !== "active") {
      return NextResponse.json({ error: "The washer's Stripe recipient account is not ready to receive transfers." }, { status: 409 });
    }

    const stripeAccount = await stripeRequest<StripeAccount>(
      `/v2/core/accounts/${encodeURIComponent(connected.stripe_account_id)}?include%5B%5D=configuration.recipient`,
      { apiVersion: STRIPE_V2_API_VERSION },
    );
    const capabilityStatus = stripeAccount.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
    if (capabilityStatus !== "active") {
      return NextResponse.json({ error: "Stripe reports that the washer's transfer capability is not active." }, { status: 409 });
    }

    if (payment.stripe_charge_id) {
      const disputes = await stripeRequest<StripeDisputeList>(
        `/v1/disputes?charge=${encodeURIComponent(payment.stripe_charge_id)}&limit=100`,
      );
      const activeDisputes = (disputes.data ?? []).filter(dispute =>
        ["needs_response", "under_review", "warning_needs_response", "warning_under_review"].includes(dispute.status ?? ""),
      );
      if (activeDisputes.length > 0) {
        return NextResponse.json({ error: "An active Stripe dispute blocks washer transfer release." }, { status: 409 });
      }
    }

    const transferGroup = payment.stripe_transfer_group || `WASHMATE_ORDER_${order.id}`;
    const transfer = await stripeRequest<StripeTransfer>("/v1/transfers", {
      method: "POST",
      form: stripeForm({
        amount: earning.amount_cents,
        currency: earning.currency.toLowerCase(),
        destination: connected.stripe_account_id,
        transfer_group: transferGroup,
        "metadata[washmate_earning_id]": earning.id,
        "metadata[washmate_order_id]": order.id,
        "metadata[washmate_order_number]": order.order_number,
      }),
      idempotencyKey: `washmate-connect-transfer-earning-${earning.id}`,
    });
    if (!transfer.id?.startsWith("tr_")) throw new Error("Stripe did not return a valid transfer ID.");

    const paidAt = new Date().toISOString();
    const { data: updated, error: updateError } = await db.from("contractor_earnings").update({
      status: "paid",
      stripe_transfer_id: transfer.id,
      payout_provider: "stripe_connect",
      payout_reference: transfer.id,
      paid_at: paidAt,
      held_reason: null,
      failure_reason: null,
      updated_at: paidAt,
    }).eq("id", earning.id).eq("status", "approved").is("stripe_transfer_id", null)
      .select("id,stripe_transfer_id,status").maybeSingle();

    if (updateError) throw updateError;
    if (!updated) {
      const { data: current, error: currentError } = await db.from("contractor_earnings")
        .select("stripe_transfer_id,status").eq("id", earning.id).maybeSingle();
      if (currentError) throw currentError;
      if (current?.stripe_transfer_id !== transfer.id) {
        throw new Error("Stripe transfer exists but the earning ledger could not be reconciled; retry with the same earning ID.");
      }
    }

    const { error: eventError } = await db.from("contractor_earning_events").insert({
      earning_id: earning.id,
      actor_id: auth.user.id,
      event_type: "stripe_transfer_created",
      from_status: "approved",
      to_status: "paid",
      amount_cents: earning.amount_cents,
      reason: "Washer transfer released after verified order completion.",
      provider_reference: transfer.id,
      idempotency_key: `washmate-stripe-transfer-created-${earning.id}`,
      metadata: { stripe_account_id: connected.stripe_account_id, transfer_group: transferGroup },
    });
    if (eventError && eventError.code !== "23505") throw eventError;

    return NextResponse.json({
      success: true,
      transferId: transfer.id,
      amountCents: earning.amount_cents,
      status: "transferred_to_stripe_balance",
      message: "Funds were transferred to the washer's Stripe balance. Stripe controls the subsequent bank payout schedule.",
    });
  } catch (error) {
    console.error("WashMate Stripe Connect transfer release failed:", error);
    return NextResponse.json({ error: "The washer transfer could not be completed or reconciled. Retry using the same earning ID or reconcile it in Stripe before any manual adjustment." }, { status: 500 });
  }
}
