import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, STRIPE_V2_API_VERSION } from "@/lib/payments/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { supabase, user, error: authError } = await createRequestClient(request);
  if (authError || !user || !supabase) {
    return NextResponse.json({ error: "Sign in to claim this order." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const orderId = typeof body?.orderId === "string" ? body.orderId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    return NextResponse.json({ error: "Choose a valid order." }, { status: 400 });
  }

  const db = createAdminClient();
  const { data: orderBeforeClaim, error: orderLookupError } = await db.from("orders")
    .select("id,is_test,status,provider_id").eq("id", orderId).maybeSingle();
  if (orderLookupError || !orderBeforeClaim) {
    return NextResponse.json({ error: "This WashMate order could not be verified." }, { status: 404 });
  }
  if (orderBeforeClaim.status !== "pickup_scheduled" || orderBeforeClaim.provider_id) {
    return NextResponse.json({ error: "Only paid, unassigned orders can be claimed." }, { status: 409 });
  }

  // This narrowly scoped bypass exists only for an unexpired staging test-washer
  // access record and a test order. Production claims always require active Connect.
  const { data: testAccess, error: testAccessError } = await db.rpc(
    "wm_is_staging_test_washer_access",
    { p_user_id: user.id },
  );
  const stagingTestClaim = process.env.STRIPE_ENVIRONMENT?.trim().toLowerCase() === "sandbox"
    && orderBeforeClaim.is_test === true
    && !testAccessError
    && testAccess === true;

  if (!stagingTestClaim) {
    if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
      return NextResponse.json({ error: "Washer claims are paused until Stripe Connect payouts are enabled." }, { status: 503 });
    }

    const { data: connected, error: connectedError } = await db.from("stripe_connected_accounts")
      .select("stripe_account_id").eq("provider_id", user.id).maybeSingle();
    if (connectedError) return NextResponse.json({ error: "Your Stripe payout status could not be verified." }, { status: 503 });
    if (!connected?.stripe_account_id) {
      return NextResponse.json({ error: "Complete Stripe payout onboarding before claiming customer orders." }, { status: 403 });
    }

    try {
      const stripeAccount = await stripeRequest<{
        id: string;
        configuration?: {
          recipient?: {
            capabilities?: {
              stripe_balance?: {
                stripe_transfers?: { status?: string };
              };
            };
          };
        };
      }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient`, {
        apiVersion: STRIPE_V2_API_VERSION,
      });
      const transfersStatus = stripeAccount.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "pending";
      if (transfersStatus !== "active") {
        return NextResponse.json({ error: "Stripe has not enabled transfers for your washer account yet. Finish any outstanding onboarding steps before claiming orders." }, { status: 403 });
      }
      const { error: syncError } = await db.from("stripe_connected_accounts").update({
        account_status: "active",
        transfers_status: "active",
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("provider_id", user.id);
      if (syncError) return NextResponse.json({ error: "Your Stripe payout status could not be saved." }, { status: 503 });
    } catch (caught) {
      return NextResponse.json({ error: caught instanceof Error ? caught.message : "Your Stripe payout status could not be verified." }, { status: 503 });
    }
  }

  const { data: claimRows, error: claimError } = await supabase.rpc("wm_claim_broadcast_order", {
    p_order_id: orderId,
  });
  if (claimError) {
    const conflict = /already been claimed|no longer available|paid order/i.test(claimError.message);
    return NextResponse.json({ error: claimError.message }, { status: conflict ? 409 : 403 });
  }
  const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
  if (!claim?.order_id || claim.washer_id !== user.id) {
    return NextResponse.json({ error: "The order claim could not be confirmed." }, { status: 409 });
  }

  const [{ data: assignedOrder, error: assignedOrderError }, { data: payment, error: paymentError }] = await Promise.all([
    db.from("orders").select("id,order_number,customer_id,provider_id,is_test,total_cents,tip_cents")
      .eq("id", orderId).eq("provider_id", user.id).maybeSingle(),
    db.from("payments").select("id,status,provider_id,payment_provider,is_test,amount_cents,tip_cents,stripe_payment_intent_id,stripe_charge_id")
      .eq("order_id", orderId).maybeSingle(),
  ]);
  if (assignedOrderError || paymentError || !assignedOrder || !payment
    || payment.status !== "succeeded" || payment.provider_id !== user.id
    || payment.payment_provider !== "stripe"
    || Boolean(payment.is_test) !== Boolean(assignedOrder.is_test)
    || Number(payment.amount_cents) !== Number(assignedOrder.total_cents) + Number(assignedOrder.tip_cents ?? 0)
    || Number(payment.tip_cents ?? 0) !== Number(assignedOrder.tip_cents ?? 0)
    || !payment.stripe_payment_intent_id || !payment.stripe_charge_id) {
    return NextResponse.json({
      ok: true, assigned: true, orderNumber: claim.order_number,
      earningsLedgerPending: true,
      message: "The paid order is assigned. WashMate is reconciling its washer earnings record; do not collect payment from the customer again.",
    });
  }

  // The claim RPC creates the production earning in the same database transaction
  // as the single-winner assignment. Do not call the public compatibility RPC here:
  // it can create a second ledger attempt and its legacy Square guard is not used by
  // the Stripe-native private implementation invoked inside the claim transaction.

  return NextResponse.json({
    ok: true,
    assigned: true,
    orderNumber: assignedOrder.order_number,
    paymentConfirmed: true,
    message: "You claimed this paid WashMate order. The customer has already paid; washer earnings remain held until the order is completed and approved.",
  });
}
