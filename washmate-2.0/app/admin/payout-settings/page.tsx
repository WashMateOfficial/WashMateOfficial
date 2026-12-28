"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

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
  pricing_version: string;
  payout_batch_id: string | null;
  payout_provider: string | null;
  payout_reference: string | null;
  held_reason: string | null;
  failure_reason: string | null;
  created_at: string;
};
type Batch = {
  id: string;
  status: string;
  payout_provider: string;
  total_amount_cents: number;
  currency: string;
  created_at: string;
  approved_at: string | null;
  completed_at: string | null;
};
type Data = { earnings: Earning[]; batches: Batch[] };

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}
function label(status: string) { return status.replaceAll("_", " "); }

export default function PayoutSettingsPage() {
  const [data, setData] = useState<Data>({ earnings: [], batches: [] });
  const [selected, setSelected] = useState<string[]>([]);
  const [provider, setProvider] = useState("manual_ach");
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/contractor-payouts", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Contractor payout records could not be loaded.");
      setData(body as Data);
      setSelected([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Contractor payout records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(key: string, payload: Record<string, unknown>) {
    setWorking(key);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/contractor-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Payout action could not be completed.");
      setNotice("Payout record updated. No money was transferred by WashMate through this screen.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Payout action could not be completed.");
    } finally {
      setWorking(null);
    }
  }

  const selectable = useMemo(() => data.earnings.filter(row => row.status === "approved" || row.status === "failed"), [data.earnings]);
  const selectedTotal = selectable.filter(row => selected.includes(row.id)).reduce((sum, row) => sum + row.amount_cents, 0);

  function toggle(id: string, checked: boolean) {
    setSelected(current => checked ? [...current, id] : current.filter(item => item !== id));
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/admin/dispatch">Dispatch</Link>
      </nav>
      <section className="wrap" style={{ maxWidth: 900, padding: "56px 20px 100px" }}>
        <span className="mini-label">ADMIN · CONTRACTOR PAYOUTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Contractor earnings and payouts</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          WashMate collects the full customer payment. Contractors are paid separately from WashMate business funds.
          This screen records approvals and external payments; it does not initiate bank transfers or collect contractor bank details.
        </p>
        <section style={{ marginTop: 22, padding: 20, border: "1px solid #d8e3d9", borderRadius: 16, background: "#fff" }}>
          <h2 style={{ marginTop: 0 }}>Approved compensation policy</h2>
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>1 bag laundry subtotal</span><strong>$25.00</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>2 bag laundry subtotal</span><strong>$35.00</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>3 bag laundry subtotal</span><strong>$45.00</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Contractor compensation</span><strong>65% of laundry subtotal + $5.99/order</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>WashMate gross share</span><strong>35% of laundry subtotal</strong></div>
          </div>
          <p style={{ color: "#637168", fontSize: 12, lineHeight: 1.5, marginBottom: 0 }}>
            The 35% is gross share, not net profit. Processing fees, refunds, taxes, and operating expenses are accounted for separately.
            Earnings cannot be approved until the order is delivered and refund review is clear.
          </p>
        </section>

        {notice && <p role="status" className="dispatch-notice">{notice}</p>}
        {error && <p role="alert" className="dispatch-notice">{error}</p>}

        <section style={{ marginTop: 28, padding: 20, border: "1px solid #d8e3d9", borderRadius: 16, background: "#fff" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }}>Earnings ledger</h2>
            <button className="button button-light" type="button" disabled={loading} onClick={() => void refresh()}>{loading ? "Refreshing…" : "Refresh"}</button>
          </div>
          {loading ? <p>Loading contractor earnings…</p> : data.earnings.length === 0 ? <p style={{ color: "#637168" }}>No contractor earnings have been recorded yet.</p> : (
            <div style={{ display: "grid", gap: 14, marginTop: 16 }}>
              {data.earnings.map(row => (
                <article key={row.id} style={{ borderTop: "1px solid #edf0ec", paddingTop: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <strong>{row.contractor_name} · {row.order_number ? `Order #${row.order_number}` : "WashMate order"}</strong>
                      <p style={{ margin: "4px 0", color: "#637168", fontSize: 12 }}>Order status: {label(row.order_status)} · Earning: {label(row.status)}</p>
                    </div>
                    <strong style={{ fontSize: 19 }}>{money(row.amount_cents)}</strong>
                  </div>
                  {row.held_reason && <p style={{ color: "#8a5b1d", fontSize: 12 }}>Hold: {row.held_reason}</p>}
                  {row.failure_reason && <p style={{ color: "#8f3028", fontSize: 12 }}>Last payout failure: {row.failure_reason}</p>}
                  {row.payout_reference && <p style={{ color: "#637168", fontSize: 12 }}>External payout reference: {row.payout_reference}</p>}
                  {row.status === "pending" && row.order_status === "delivered" && (
                    <button className="button button-light" type="button" disabled={working === row.id} onClick={() => void act(row.id, { action: "approve_earning", earningId: row.id })}>
                      {working === row.id ? "Approving…" : "Approve earning"}
                    </button>
                  )}
                  {row.status === "pending" && row.order_status !== "delivered" && <small style={{ color: "#637168" }}>Approval waits for delivery.</small>}
                  {(row.status === "approved" || row.status === "failed") && (
                    <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, fontSize: 13 }}>
                      <input type="checkbox" checked={selected.includes(row.id)} onChange={event => toggle(row.id, event.target.checked)} />
                      Include in payout batch
                    </label>
                  )}
                  {row.status === "scheduled" && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                      <button className="button button-dark" type="button" disabled={working === row.id} onClick={() => {
                        const reference = window.prompt("Enter the exact bank, check, or payroll payout reference:");
                        if (reference?.trim()) void act(row.id, { action: "mark_paid", earningId: row.id, payoutReference: reference.trim() });
                      }}>Record paid</button>
                      <button className="button button-light" type="button" disabled={working === row.id} onClick={() => {
                        const reason = window.prompt("Describe why this external payout failed:");
                        if (reason?.trim()) void act(row.id, { action: "mark_failed", earningId: row.id, failureReason: reason.trim() });
                      }}>Record failed</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          {selected.length > 0 && (
            <section style={{ marginTop: 20, padding: 16, background: "#f5f8f5", borderRadius: 12 }}>
              <strong>{selected.length} earnings selected · {money(selectedTotal)}</strong>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 12 }}>
                <select value={provider} onChange={event => setProvider(event.target.value)} aria-label="External payout method">
                  <option value="manual_ach">Manual ACH / bank transfer</option>
                  <option value="square_payroll">Square Payroll (external)</option>
                  <option value="check">Check</option>
                  <option value="other">Other external method</option>
                </select>
                <button className="button button-dark" type="button" disabled={!!working} onClick={() => void act("create_batch", { action: "create_batch", earningIds: selected, payoutProvider: provider })}>
                  {working === "create_batch" ? "Creating…" : "Create draft payout batch"}
                </button>
              </div>
            </section>
          )}
        </section>

        <section style={{ marginTop: 28, padding: 20, border: "1px solid #d8e3d9", borderRadius: 16, background: "#fff" }}>
          <h2 style={{ marginTop: 0 }}>Payout batches</h2>
          {data.batches.length === 0 ? <p style={{ color: "#637168" }}>No payout batches have been created.</p> : (
            <div style={{ display: "grid", gap: 14 }}>
              {data.batches.map(batch => (
                <article key={batch.id} style={{ borderTop: "1px solid #edf0ec", paddingTop: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div><strong>Batch {batch.id.slice(0, 8)}</strong><p style={{ margin: "4px 0", color: "#637168", fontSize: 12 }}>{label(batch.status)} · {label(batch.payout_provider)}</p></div>
                    <strong>{money(batch.total_amount_cents)}</strong>
                  </div>
                  {batch.status === "draft" && <button className="button button-dark" type="button" disabled={working === batch.id} onClick={() => void act(batch.id, { action: "approve_batch", batchId: batch.id })}>{working === batch.id ? "Approving…" : "Approve batch and schedule earnings"}</button>}
                  {(batch.status === "approved" || batch.status === "processing") && <p style={{ color: "#637168", fontSize: 12 }}>Complete the external payments, then record each exact payout reference in the earnings ledger above.</p>}
                </article>
              ))}
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
