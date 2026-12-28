"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import StripePayoutRelease from "@/components/StripePayoutRelease";

type Earning = {
  id: string;
  order_id: string;
  order_number: number | null;
  order_status: string;
  payment_provider: string;
  contractor_name: string;
  amount_cents: number;
  currency: string;
  status: string;
  payout_reference: string | null;
  held_reason: string | null;
  failure_reason: string | null;
  refunds?: { id: string; status: string; amount_cents: number; source: string }[];
  created_at: string;
};
type Data = { earnings: Earning[] };

function money(cents: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
function label(value: string) { return value.replaceAll("_", " "); }

export default function PayoutSettingsPage() {
  const [data, setData] = useState<Data>({ earnings: [] });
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
      if (!response.ok) throw new Error(result.error || "Contractor earnings could not be loaded.");
      setData({ earnings: result.earnings ?? [] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Contractor earnings could not be loaded.");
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
      setNotice("Earning approved. The Stripe transfer remains a separate, administrator-authorized action.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The earning could not be approved.");
    } finally {
      setWorking(null);
    }
  }

  const pending = data.earnings.filter(row => row.status === "pending" && row.payment_provider === "stripe");
  const review = data.earnings.filter(row => ["held", "paid", "reversed"].includes(row.status));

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
        <span className="mini-label">ADMIN · CONTRACTOR PAYMENTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Washer earnings & Stripe payouts</h1>
        <p style={{ color: "#637168", lineHeight: 1.6, maxWidth: 760 }}>
          Review completed orders, approve eligible washer earnings, then separately authorize Stripe Connect transfers.
          Funds are not released to a washer merely because a customer payment succeeds.
        </p>

        <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }}>Compensation policy</h2>
            <button className="button button-light" type="button" disabled={loading} onClick={() => void refresh()}>Refresh records</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 12, marginTop: 16 }}>
            <div><strong>Washer share</strong><p style={{ margin: "5px 0", color: "#637168" }}>80% of service subtotal</p></div>
            <div><strong>Distance compensation</strong><p style={{ margin: "5px 0", color: "#637168" }}>Passed through separately</p></div>
            <div><strong>WashMate share</strong><p style={{ margin: "5px 0", color: "#637168" }}>20% of service subtotal</p></div>
            <div><strong>Optional tips</strong><p style={{ margin: "5px 0", color: "#637168" }}>100% to the washer</p></div>
          </div>
          <p style={{ color: "#637168", fontSize: 12, lineHeight: 1.6, marginBottom: 0 }}>
            Stripe processing fees, taxes, refunds and operating expenses are separate. WashMate&apos;s 20% gross share is not net profit.
          </p>
        </section>

        {notice ? <p role="status" style={{ marginTop: 18, color: "#286543" }}>{notice}</p> : null}
        {error ? <p role="alert" style={{ marginTop: 18, color: "#8f3028" }}>{error}</p> : null}
        {loading ? <p role="status" style={{ marginTop: 24 }}>Loading washer records…</p> : <>
          <StripePayoutRelease />
          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Review pending earnings</h2>
            <p style={{ color: "#637168", fontSize: 13 }}>Only delivered orders with successful Stripe payments and no active refund can be approved. The database rechecks these rules.</p>
            {pending.length === 0 ? <p style={{ color: "#637168" }}>No pending Stripe earnings.</p> : pending.map(row => (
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
            {review.length === 0 ? <p style={{ color: "#637168" }}>No held or completed earnings to review.</p> : review.map(row => (
              <article key={row.id} style={{ borderTop: "1px solid #edf0ec", padding: "12px 0" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <strong>Order #{row.order_number ?? "—"} · {row.contractor_name} · {label(row.status)}</strong>
                  <strong>{money(row.amount_cents, row.currency)}</strong>
                </div>
                {row.held_reason ? <p style={{ margin: "5px 0", color: "#8a5b1d", fontSize: 12 }}>Hold reason: {row.held_reason}</p> : null}
                {row.payout_reference ? <p style={{ margin: "5px 0", color: "#637168", fontSize: 12 }}>Stripe transfer reference: {row.payout_reference}</p> : null}
                {row.failure_reason ? <p style={{ margin: "5px 0", color: "#8f3028", fontSize: 12 }}>Failure: {row.failure_reason}</p> : null}
                {row.refunds?.length ? <p style={{ margin: "5px 0", color: "#8a5b1d", fontSize: 12 }}>Refund requests: {row.refunds.map(refund => label(refund.status) + " (" + money(refund.amount_cents) + ")").join(" · ")}. Review adjustments before releasing held earnings.</p> : null}
              </article>
            ))}
          </section>
        </>}
      </section>
    </main>
  );
}
