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
  if (profile?.role !== "admin") return NextResponse.json({ error: "WashMate administrator access is required." }, { status: 403 });

  const { data: earnings, error } = await db.from("contractor_earnings")
    .select("id,order_id,contractor_id,amount_cents,status,held_reason,stripe_transfer_id")
    .eq("status", "approved").is("adjustment_of", null).order("approved_at", { ascending: true }).limit(50);
  if (error) return NextResponse.json({ error: "Approved washer earnings could not be loaded." }, { status: 500 });

  const results: Array<{ earningId: string; status: string; transferId?: string; reason?: string }> = [];
  for (const earning of earnings ?? []) {
    try {
      if (earning.held_reason || earning.stripe_transfer_id) {
        results.push({ earningId: earning.id, status: "skipped", reason: "Earning is held or already has a Stripe transfer." });
        continue;
      }
      const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: connected, error: connectedError }] = await Promise.all([
        db.from("orders").select("id,status,provider_id").eq("id", earning.order_id).maybeSingle(),
        db.from("payments").select("status,payment_provider,stripe_charge_id,amount_cents").eq("order_id", earning.order_id).eq("payment_provider", "stripe").maybeSingle(),
        db.from("stripe_connected_accounts").select("stripe_account_id,transfers_status").eq("provider_id", earning.contractor_id).maybeSingle(),
      ]);
      if (orderError || paymentError || connectedError) throw orderError ?? paymentError ?? connectedError;
      if (!order || order.status !== "delivered" || order.provider_id !== earning.contractor_id) {
        results.push({ earningId: earning.id, status: "skipped", reason: "Order is not delivered or washer assignment does not match." });
        continue;
      }
      if (!payment || payment.status !== "succeeded" || !payment.stripe_charge_id) {
        results.push({ earningId: earning.id, status: "skipped", reason: "A successful Stripe charge is required before payout." });
        continue;
      }
      if (!connected?.stripe_account_id) {
        results.push({ earningId: earning.id, status: "skipped", reason: "Washer has not completed Stripe payout onboarding." });
        continue;
      }
      const account = await stripeRequest<{
        configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } };
      }>(`/v2/core/accounts/${connected.stripe_account_id}?include%5B%5D=configuration.recipient`, { apiVersion: STRIPE_V2_API_VERSION });
      const capability = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
      if (capability !== "active") {
        results.push({ earningId: earning.id, status: "skipped", reason: "Stripe has not enabled transfers for this washer account." });
        continue;
      }

      const transferGroup = `washmate_order_${earning.order_id}`;
      const transfer = await stripeRequest<{ id: string }>("/v1/transfers", {
        method: "POST",
        form: stripeForm({
          amount: earning.amount_cents,
          currency: "usd",
          destination: connected.stripe_account_id,
          source_transaction: payment.stripe_charge_id,
          transfer_group: transferGroup,
          "metadata[washmate_earning_id]": earning.id,
          "metadata[washmate_order_id]": earning.order_id,
        }),
        idempotencyKey: `washmate-earning-transfer-${earning.id}`,
      });
      const now = new Date().toISOString();
      const { error: updateError } = await db.from("contractor_earnings").update({
        status: "paid",
        payout_provider: "stripe",
        payout_reference: transfer.id,
        stripe_transfer_id: transfer.id,
        paid_at: now,
        held_reason: null,
        updated_at: now,
      }).eq("id", earning.id).eq("status", "approved");
      if (updateError) throw updateError;
      await db.from("contractor_earning_events").insert({
        earning_id: earning.id,
        actor_id: user.id,
        event_type: "stripe_transfer_created",
        from_status: "approved",
        to_status: "paid",
        amount_cents: earning.amount_cents,
        reason: "Admin-approved washer payout released after delivered order and active Stripe transfers capability.",
        provider_reference: transfer.id,
        idempotency_key: `stripe-transfer-created:${earning.id}`,
        metadata: { stripe_charge_id: payment.stripe_charge_id, stripe_account_id: connected.stripe_account_id },
      });
      results.push({ earningId: earning.id, status: "paid", transferId: transfer.id });
    } catch (caught) {
      results.push({ earningId: earning.id, status: "failed", reason: caught instanceof Error ? caught.message : "Stripe transfer failed." });
    }
  }
  return NextResponse.json({ processed: results.length, results });
}
