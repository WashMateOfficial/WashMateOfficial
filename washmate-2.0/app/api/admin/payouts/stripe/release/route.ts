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
  if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
    return NextResponse.json({ error: "Stripe Connect staging is paused until the WashMate platform owner accepts the Connect loss-liability terms in the Stripe sandbox Dashboard." }, { status: 503 });
  }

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
      const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: connected, error: connectedError }, { data: refunds, error: refundsError }] = await Promise.all([
        db.from("orders").select("id,status,provider_id,customer_id,total_cents,tip_cents,is_test").eq("id", earning.order_id).maybeSingle(),
        db.from("payments").select("status,payment_provider,stripe_charge_id,amount_cents,currency,provider_id,customer_id,is_test,stripe_transfer_group,tip_cents").eq("order_id", earning.order_id).eq("payment_provider", "stripe").maybeSingle(),
        db.from("stripe_connected_accounts").select("stripe_account_id,transfers_status").eq("provider_id", earning.contractor_id).maybeSingle(),
        db.from("refund_requests").select("id,status").eq("order_id", earning.order_id).in("status", ["pending_review", "approved", "processing", "succeeded"]),
      ]);
      if (orderError || paymentError || connectedError || refundsError) throw orderError ?? paymentError ?? connectedError ?? refundsError;
      if (!order || order.status !== "delivered" || order.is_test || order.provider_id !== earning.contractor_id) {
        results.push({ earningId: earning.id, status: "skipped", reason: "Order is not a delivered production order assigned to this washer." });
        continue;
      }
      if (!payment || payment.status !== "succeeded" || !payment.stripe_charge_id ||
          payment.customer_id !== order.customer_id || payment.provider_id !== earning.contractor_id ||
          payment.is_test || payment.amount_cents !== order.total_cents + Number(payment.tip_cents ?? 0) ||
          String(payment.currency ?? "").toLowerCase() !== "usd") {
        results.push({ earningId: earning.id, status: "skipped", reason: "A matching successful production Stripe charge is required before payout." });
        continue;
      }
      if ((refunds ?? []).length > 0) {
        results.push({ earningId: earning.id, status: "skipped", reason: "An open or completed refund request blocks washer transfer release." });
        continue;
      }
      const disputes = await stripeRequest<{ data?: Array<{ status?: string }> }>(
        `/v1/disputes?charge=${encodeURIComponent(payment.stripe_charge_id)}&limit=100`,
      );
      if ((disputes.data ?? []).some(dispute =>
        ["needs_response", "under_review", "warning_needs_response", "warning_under_review"].includes(dispute.status ?? ""),
      )) {
        results.push({ earningId: earning.id, status: "skipped", reason: "An active Stripe dispute blocks washer transfer release." });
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
      const { error: accountSyncError } = await db.from("stripe_connected_accounts").update({
        account_status: "active",
        transfers_status: "active",
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("provider_id", earning.contractor_id);
      if (accountSyncError) throw accountSyncError;

      // Atomically reserve this approved earning before creating a Stripe transfer.
      // Refund/dispute webhooks can still place it on hold while Stripe is processing;
      // the post-transfer compare-and-set below then reverses any transfer that raced a hold.
      const { data: reserved, error: reserveError } = await db.from("contractor_earnings")
        .update({ status: "scheduled", updated_at: new Date().toISOString() })
        .eq("id", earning.id).eq("status", "approved").is("held_reason", null)
        .select("id").maybeSingle();
      if (reserveError) throw reserveError;
      if (!reserved) {
        results.push({ earningId: earning.id, status: "skipped", reason: "Earning changed status or was placed on hold before payout reservation." });
        continue;
      }

      const transferGroup = payment.stripe_transfer_group || `washmate_order_${earning.order_id}`;
      let transfer: { id: string };
      try {
        transfer = await stripeRequest<{ id: string }>("/v1/transfers", {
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
      } catch (transferError) {
        await db.from("contractor_earnings").update({
          status: "approved",
          failure_reason: transferError instanceof Error ? transferError.message.slice(0, 500) : "Stripe transfer failed.",
          updated_at: new Date().toISOString(),
        }).eq("id", earning.id).eq("status", "scheduled");
        throw transferError;
      }

      const now = new Date().toISOString();
      const { data: paidRow, error: updateError } = await db.from("contractor_earnings").update({
        status: "paid",
        payout_provider: "stripe",
        payout_reference: transfer.id,
        stripe_transfer_id: transfer.id,
        paid_at: now,
        failure_reason: null,
        held_reason: null,
        updated_at: now,
      }).eq("id", earning.id).eq("status", "scheduled").is("held_reason", null)
        .select("id").maybeSingle();
      if (updateError || !paidRow) {
        // A refund/dispute or other hold won the race. Reverse the just-created transfer
        // instead of paying a washer after the earning was blocked.
        try {
          const reversal = await stripeRequest<{ id: string }>(`/v1/transfers/${transfer.id}/reversals`, {
            method: "POST",
            form: stripeForm({ amount: earning.amount_cents }),
            idempotencyKey: `washmate-race-reversal-${earning.id}`,
          });
          const { error: holdUpdateError } = await db.from("contractor_earnings").update({
            status: "reversed",
            payout_provider: "stripe",
            payout_reference: transfer.id,
            stripe_transfer_id: transfer.id,
            stripe_reversed_cents: earning.amount_cents,
            held_reason: "Payout was reversed because a refund/dispute hold was placed during transfer creation.",
            updated_at: new Date().toISOString(),
          }).eq("id", earning.id);
          if (holdUpdateError) throw holdUpdateError;
          const { error: eventError } = await db.from("contractor_earning_events").insert({
            earning_id: earning.id,
            actor_id: user.id,
            event_type: "stripe_transfer_reversed",
            from_status: "scheduled",
            to_status: "reversed",
            amount_cents: earning.amount_cents,
            reason: "Transfer was reversed because a payout hold won the race with Stripe transfer creation.",
            provider_reference: reversal.id,
            idempotency_key: `stripe-race-reversal-event:${earning.id}`,
            metadata: { stripe_transfer_id: transfer.id },
          });
          if (eventError && eventError.code !== "23505") throw eventError;
          results.push({ earningId: earning.id, status: "reversed", transferId: transfer.id, reason: "A refund/dispute hold was placed during payout; the transfer was reversed." });
        } catch (reversalError) {
          await db.from("contractor_earnings").update({
            status: "held",
            payout_provider: "stripe",
            payout_reference: transfer.id,
            stripe_transfer_id: transfer.id,
            held_reason: "A payout hold raced with transfer creation and automatic reversal failed. Manual reconciliation is required.",
            failure_reason: reversalError instanceof Error ? reversalError.message.slice(0, 500) : "Transfer reversal failed.",
            updated_at: new Date().toISOString(),
          }).eq("id", earning.id);
          results.push({ earningId: earning.id, status: "held", transferId: transfer.id, reason: "Transfer created during a payout hold; automatic reversal failed and needs review." });
        }
        continue;
      }

      const { error: eventError } = await db.from("contractor_earning_events").insert({
        earning_id: earning.id,
        actor_id: user.id,
        event_type: "stripe_transfer_created",
        from_status: "scheduled",
        to_status: "paid",
        amount_cents: earning.amount_cents,
        reason: "Admin-approved washer payout released after delivered order and active Stripe transfers capability.",
        provider_reference: transfer.id,
        idempotency_key: `stripe-transfer-created:${earning.id}`,
        metadata: { stripe_charge_id: payment.stripe_charge_id, stripe_account_id: connected.stripe_account_id },
      });
      if (eventError && eventError.code !== "23505") {
        console.error("WashMate Stripe transfer succeeded but the earning audit event could not be recorded:", eventError);
        results.push({
          earningId: earning.id,
          status: "paid",
          transferId: transfer.id,
          reason: "Stripe transfer completed. The payout audit event needs administrator follow-up.",
        });
        continue;
      }
      results.push({ earningId: earning.id, status: "paid", transferId: transfer.id });
    } catch (caught) {
      results.push({ earningId: earning.id, status: "failed", reason: caught instanceof Error ? caught.message : "Stripe transfer failed." });
    }
  }
  return NextResponse.json({ processed: results.length, results });
}
