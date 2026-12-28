"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import StripePayoutRelease from "@/components/StripePayoutRelease";

type Earning = {
  id: string;
  order_id: string;
  order_number: number | null;
  order_status: string;
  contractor_id: string;
  contractor_name: string;
  amount_cents: number;
  currency: string;
  status: string;
  payout_provider: string | null;
  payout_reference: string | null;
  approved_at: string | null;
  paid_at: string | null;
  held_reason: string | null;
  failure_reason: string | null;
  refunds: { id: string; status: string; amount_cents: number }[];
  created_at: string;
};
type Batch = {
  id: string;
  status: string;
  payout_provider: string | null;
  external_batch_reference: string | null;
  total_amount_cents: number;
  currency: string;
  created_at: string;
  approved_at: string | null;
  completed_at: string | null;
};
type Data = { earnings: Earning[]; batches: Batch[] };

function money(cents: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
function label(value: string) { return value.replaceAll("_", " "); }

export default function PayoutSettingsPage() {
  const [data, setData] = useState<Data>({ earnings: [], batches: [] });
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/contractor-payouts", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Contractor payout records could not be loaded.");
      setData({ earnings: result.earnings ?? [], batches: result.batches ?? [] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Contractor payout records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function approveEarning(earningId: string) {
    setWorking(earningId);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/contractor-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve_earning", earningId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "The earning could not be approved.");
      setNotice("Earning approved. No transfer has been sent yet; use the Stripe Connect release control when ready.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The earning could not be approved.");
    } finally {
      setWorking(null);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <Link className="booking-back" href="/admin/dispatch">Operations</Link>
          <Link className="booking-back" href="/admin/stripe">Stripe Connect</Link>
        </div>
      </nav>
      <section className="wrap" style={{ maxWidth: 1040, padding: "48px 20px 100px" }}>
        <span className="mini-label">ADMIN · STRIPE CONNECT PAYOUTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Contractor earnings & payouts</h1>
        <p style={{ color: "#637168", lineHeight: 1.6, maxWidth: 760 }}>
          Customers pay WashMate through Stripe. Review each completed order and approve the washer&apos;s earning.
          A separate admin action releases the approved amount to the washer&apos;s Stripe Connect account.
          WashMate keeps 20% of the laundry subtotal, passes distance compensation separately, and sends 100% of tips to the washer.
        </p>

        <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }}>Compensation policy</h2>
            <button className="button button-light" type="button" disabled={loading} onClick={() => void refresh()}>Refresh records</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 12, marginTop: 16 }}>
            <div><strong>Washer share</strong><p style={{ margin: "5px 0", color: "#637168" }}>80% of laundry subtotal</p></div>
            <div><strong>Distance compensation</strong><p style={{ margin: "5px 0", color: "#637168" }}>Passed through separately</p></div>
            <div><strong>WashMate gross share</strong><p style={{ margin: "5px 0", color: "#637168" }}>20% of laundry subtotal</p></div>
          </div>
          <p style={{ color: "#637168", fontSize: 12, lineHeight: 1.6, marginBottom: 0 }}>
            Stripe processing fees, taxes, refunds and operating expenses are separate. The 20% gross share is not net profit.
            Optional tips are paid 100% to the washer.
          </p>
        </section>

        {notice ? <p role="status" style={{ marginTop: 18, color: "#286543" }}>{notice}</p> : null}
        {error ? <p role="alert" style={{ marginTop: 18, color: "#8f3028" }}>{error}</p> : null}
        {loading ? <p role="status" style={{ marginTop: 24 }}>Loading contractor records…</p> : <>
          <StripePayoutRelease />
          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Review pending earnings</h2>
            <p style={{ color: "#637168", fontSize: 13 }}>Only delivered orders without an active or completed refund can be approved. The database rechecks these rules.</p>
            {data.earnings.filter(row => row.status === "pending").length === 0 ? <p style={{ color: "#637168" }}>No pending earnings.</p> :
              data.earnings.filter(row => row.status === "pending").map(row => (
                <article key={row.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", borderTop: "1px solid #edf0ec", padding: "14px 0" }}>
                  <div>
                    <strong>Order #{row.order_number ?? "—"} · {row.contractor_name}</strong>
                    <p style={{ margin: "4px 0", color: "#637168", fontSize: 13 }}>Order status: {label(row.order_status)} · Created {new Date(row.created_at).toLocaleDateString()}</p>
                    <strong>{money(row.amount_cents, row.currency)}</strong>
                  </div>
                  {row.order_status === "delivered" ? (
                    <button className="button button-dark" type="button" disabled={working === row.id} onClick={() => void approveEarning(row.id)}>
                      {working === row.id ? "Approving…" : "Approve earning"}
                    </button>
                  ) : <small style={{ color: "#637168" }}>Approval waits for delivery.</small>}
                </article>
              ))}
          </section>

          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Held and completed earnings</h2>
            {data.earnings.filter(row => ["held", "paid", "reversed", "failed"].includes(row.status)).length === 0 ? <p style={{ color: "#637168" }}>No held or completed earnings to review.</p> :
              data.earnings.filter(row => ["held", "paid", "reversed", "failed"].includes(row.status)).map(row => (
                <article key={row.id} style={{ borderTop: "1px solid #edf0ec", padding: "12px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <strong>Order #{row.order_number ?? "—"} · {row.contractor_name} · {label(row.status)}</strong>
                    <strong>{money(row.amount_cents, row.currency)}</strong>
                  </div>
                  {row.held_reason ? <p style={{ margin: "5px 0", color: "#8a5b1d", fontSize: 12 }}>Hold reason: {row.held_reason}</p> : null}
                  {row.payout_reference ? <p style={{ margin: "5px 0", color: "#637168", fontSize: 12 }}>Stripe transfer reference: {row.payout_reference}</p> : null}
                  {row.failure_reason ? <p style={{ margin: "5px 0", color: "#8f3028", fontSize: 12 }}>Failure: {row.failure_reason}</p> : null}
                  {row.refunds?.length ? <p style={{ margin: "5px 0", color: "#8a5b1d", fontSize: 12 }}>Refund requests: {row.refunds.map(refund => `${label(refund.status)} (${money(refund.amount_cents)})`).join(" · ")}. Review adjustments before releasing held earnings.</p> : null}
                </article>
              ))}
          </section>

          {data.batches.length ? <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Historical payout batches</h2>
            <p style={{ color: "#637168", fontSize: 13 }}>Read-only records retained for audit. New washer payouts are released through Stripe Connect above.</p>
            {data.batches.map(batch => (
              <article key={batch.id} style={{ borderTop: "1px solid #edf0ec", padding: "14px 0" }}>
                <strong>{money(batch.total_amount_cents, batch.currency)} · {label(batch.status)}</strong>
                <p style={{ margin: "4px 0", color: "#637168", fontSize: 12 }}>Created {new Date(batch.created_at).toLocaleString()} · Method: {label(batch.payout_provider || "not recorded")}</p>
                {batch.external_batch_reference ? <small style={{ color: "#637168" }}>Reference: {batch.external_batch_reference}</small> : null}
              </article>
            ))}
          </section> : null}
        </>}
      </section>
    </main>
  );
}
