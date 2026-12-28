"use client";

import Link from "next/link";
import StripePayoutStatus from "@/components/StripePayoutStatus";
import { useCallback, useEffect, useState } from "react";

type Earning = {
  earningId: string;
  orderId: string;
  orderNumber: number | null;
  orderStatus: string;
  customerLabel: string;
  amountCents: number;
  status: "pending" | "approved" | "scheduled" | "paid" | "failed" | "held" | "reversed" | string;
  pricingVersion: string;
  payoutReference: string | null;
  approvedAt: string | null;
  scheduledAt: string | null;
  paidAt: string | null;
  heldReason: string | null;
  createdAt: string;
};
type EarningsResponse = {
  earnings: Earning[];
  totals: { pendingCents: number; approvedCents: number; paidCents: number; heldCents: number };
};

async function loadEarnings(): Promise<EarningsResponse> {
  const response = await fetch("/api/washer/earnings", { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : `Request failed (${response.status}).`);
  return data as EarningsResponse;
}

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}
function statusLabel(status: string) {
  return status.replaceAll("_", " ");
}

export default function WasherPayoutsPage() {
  const [data, setData] = useState<EarningsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await loadEarnings());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Contractor earnings could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}><Link className="booking-back" href="/washer/stripe-onboarding">Set up Stripe payouts</Link><Link className="booking-back" href="/account">My account</Link></div>
      </nav>
      <section className="wrap" style={{ maxWidth: 760, padding: "56px 20px 100px" }}>
        <span className="mini-label">WASHER PAYMENTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Your contractor earnings</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          Customers pay WashMate directly. Your earnings are recorded here, and WashMate pays approved balances separately after delivery review.
        </p>
        <StripePayoutStatus />

        {loading ? <p role="status" style={{ marginTop: 24 }}>Loading your earnings…</p> : error ? (
          <section role="alert" style={{ marginTop: 24, padding: 22, border: "1px solid #e5c7c3", borderRadius: 16, background: "#fff" }}>
            <strong>We couldn’t load your contractor earnings.</strong>
            <p style={{ color: "#8f3028", fontSize: 13 }}>{error}</p>
            <button className="button button-light" type="button" onClick={() => void refresh()}>Try again</button>
          </section>
        ) : data ? <>
          <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: 12, marginTop: 24 }}>
            {[
              ["Pending", data.totals.pendingCents],
              ["Approved / scheduled", data.totals.approvedCents],
              ["Paid", data.totals.paidCents],
              ["On hold", data.totals.heldCents],
            ].map(([label, cents]) => (
              <div key={String(label)} style={{ padding: 18, border: "1px solid #d8e3d9", borderRadius: 14, background: "#fff" }}>
                <span style={{ color: "#637168", fontSize: 12 }}>{label}</span>
                <strong style={{ display: "block", marginTop: 6, fontSize: 21 }}>{money(Number(cents))}</strong>
              </div>
            ))}
          </section>

          <section style={{ marginTop: 28, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0 }}>Earnings history</h2>
              <button className="button button-light" type="button" disabled={loading} onClick={() => void refresh()}>Refresh</button>
            </div>
            {data.earnings.length === 0 ? (
              <p style={{ color: "#637168", fontSize: 13, marginTop: 18 }}>No contractor earnings have been recorded yet. Your first paid order will appear here.</p>
            ) : (
              <div style={{ display: "grid", gap: 16, marginTop: 16 }}>
                {data.earnings.map((item) => (
                  <article key={item.earningId} style={{ borderTop: "1px solid #edf0ec", paddingTop: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                      <div>
                        <strong>{item.orderNumber ? `Order #${item.orderNumber}` : "WashMate order"}</strong>
                        <p style={{ margin: "4px 0 0", color: "#637168", fontSize: 13 }}>{item.customerLabel} · {new Date(item.createdAt).toLocaleDateString()}</p>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <strong style={{ fontSize: 20 }}>{money(item.amountCents)}</strong>
                        <p style={{ margin: "4px 0 0", color: "#637168", fontSize: 12, textTransform: "capitalize" }}>{statusLabel(item.status)}</p>
                      </div>
                    </div>
                    {item.payoutReference && <p style={{ margin: "8px 0 0", color: "#637168", fontSize: 12 }}>Payout reference: {item.payoutReference}</p>}
                    {item.paidAt && <p style={{ margin: "8px 0 0", color: "#637168", fontSize: 12 }}>Paid {new Date(item.paidAt).toLocaleDateString()}</p>}
                    {item.heldReason && <p role="status" style={{ margin: "8px 0 0", color: "#8a5b1d", fontSize: 12 }}>On hold: {item.heldReason}</p>}
                  </article>
                ))}
              </div>
            )}
          </section>
          <p style={{ marginTop: 20, color: "#78857d", fontSize: 12, lineHeight: 1.6 }}>
            Standard compensation is 80% of the laundry-service subtotal plus separately disclosed distance compensation. WashMate retains 20% of the service subtotal before processing fees and operating expenses.
            Earnings remain pending until WashMate reviews and approves them. A recorded earning is not a promise of an immediate transfer.
          </p>
        </> : null}
      </section>
    </main>
  );
}
