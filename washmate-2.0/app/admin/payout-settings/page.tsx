"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import StripePayoutRelease from "@/components/StripePayoutRelease";

type Earning = {
  id: string;
  order_id: string;
  order_number: number | null;
  order_status: string;
  payment_provider: string;
  contractor_id: string;
  contractor_name: string;
  amount_cents: number;
  currency: string;
  status: string;
  payout_batch_id: string | null;
  payout_provider: string | null;
  payout_reference: string | null;
  approved_at: string | null;
  scheduled_at: string | null;
  paid_at: string | null;
  held_reason: string | null;
  failure_reason: string | null;
  refunds?: { id: string; status: string; amount_cents: number; source: string }[];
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

const payoutMethods = [
  { value: "manual_ach", label: "Manual ACH / bank transfer" },
  { value: "check", label: "Paper check" },
  { value: "other", label: "Other external method" },
];
function money(cents: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
function label(value: string) { return value.replaceAll("_", " "); }

export default function PayoutSettingsPage() {
  const [data, setData] = useState<Data>({ earnings: [], batches: [] });
  const [selected, setSelected] = useState<string[]>([]);
  const [method, setMethod] = useState("manual_ach");
  const [references, setReferences] = useState<Record<string, string>>({});
  const [failureReasons, setFailureReasons] = useState<Record<string, string>>({});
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
      setSelected(current => current.filter(id => (result.earnings ?? []).some((row: Earning) => row.id === id && ["approved", "failed"].includes(row.status))));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Contractor payout records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const selectedTotal = useMemo(
    () => data.earnings.filter(row => selected.includes(row.id)).reduce((sum, row) => sum + row.amount_cents, 0),
    [data.earnings, selected],
  );

  async function act(key: string, action: string, payload: Record<string, unknown>) {
    setWorking(key);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/contractor-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "The payout action could not be completed.");
      setNotice("Payout record updated successfully. No money was transferred by WashMate's app.");
      await refresh();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The payout action could not be completed.");
      return false;
    } finally {
      setWorking(null);
    }
  }

  async function createBatch() {
    const created = await act("create-batch", "create_batch", { earningIds: selected, payoutProvider: method });
    if (created) setSelected([]);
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
        <span className="mini-label">ADMIN · CONTRACTOR PAYMENTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Contractor earnings & payouts</h1>
        <p style={{ color: "#637168", lineHeight: 1.6, maxWidth: 760 }}>
          WashMate collects customer payments. Review each completed order, approve the contractor earning,
          create an approved payout batch, then record the external payment only after it has actually been sent.
          Stripe Connect transfers are handled in the sandbox-only section below. This manual batch area remains for legacy external payment records and does not collect contractor bank details.
        </p>

        <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }}>Compensation policy</h2>
            <button className="button button-light" type="button" disabled={loading} onClick={() => void refresh()}>Refresh records</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 12, marginTop: 16 }}>
            <div><strong>Contractor share</strong><p style={{ margin: "5px 0", color: "#637168" }}>80% of laundry subtotal</p></div>
            <div><strong>Pickup & delivery</strong><p style={{ margin: "5px 0", color: "#637168" }}>Distance compensation passed through</p></div>
            <div><strong>WashMate gross share</strong><p style={{ margin: "5px 0", color: "#637168" }}>20% of laundry subtotal</p></div>
          </div>
          <p style={{ color: "#637168", fontSize: 12, lineHeight: 1.6, marginBottom: 0 }}>
            Processing fees, taxes, refunds and operating expenses are separate. The 20% gross share is not net profit.
            Four or more bags require a custom quote.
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
                    <button className="button button-dark" type="button" disabled={working === row.id} onClick={() => void act(row.id, "approve_earning", { earningId: row.id })}>
                      {working === row.id ? "Approving…" : "Approve earning"}
                    </button>
                  ) : <small style={{ color: "#637168" }}>Approval waits for delivery.</small>}
                </article>
              ))}
          </section>

          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Create a payout batch</h2>
            <p style={{ color: "#637168", fontSize: 13 }}>Select approved earnings or failed payouts eligible for a retry. Creating a batch reserves the records; it does not send payment.</p>
            {data.earnings.filter(row => (row.status === "approved" || row.status === "failed") && row.payment_provider === "square").length === 0 ? <p style={{ color: "#637168" }}>No legacy Square earnings are eligible for manual payout batching. Stripe earnings must be released through Stripe Connect above.</p> :
              data.earnings.filter(row => (row.status === "approved" || row.status === "failed") && row.payment_provider === "square").map(row => (
                <label key={row.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderTop: "1px solid #edf0ec" }}>
                  <input type="checkbox" checked={selected.includes(row.id)} onChange={event => setSelected(current => event.target.checked ? [...current, row.id] : current.filter(id => id !== row.id))} />
                  <span style={{ flex: 1 }}><strong>Order #{row.order_number ?? "—"} · {row.contractor_name}</strong><small style={{ display: "block", color: "#637168" }}>{label(row.status)}{row.failure_reason ? " · " + row.failure_reason : ""}</small></span>
                  <strong>{money(row.amount_cents, row.currency)}</strong>
                </label>
              ))}
            <div style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", marginTop: 16 }}>
              <label style={{ display: "grid", gap: 6, minWidth: 230, flex: 1 }}><span className="mini-label">EXTERNAL PAYOUT METHOD</span>
                <select value={method} onChange={event => setMethod(event.target.value)} style={{ padding: 12, border: "1px solid #cbdccf", borderRadius: 10 }}>
                  {payoutMethods.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <div><small style={{ display: "block", color: "#637168" }}>{selected.length} selected</small><strong>{money(selectedTotal)}</strong></div>
              <button className="button button-dark" type="button" disabled={!selected.length || !!working} onClick={() => void createBatch()}>{working === "create-batch" ? "Creating…" : "Create draft batch"}</button>
            </div>
          </section>

          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Payout batches</h2>
            {data.batches.length === 0 ? <p style={{ color: "#637168" }}>No payout batches have been created.</p> : data.batches.map(batch => (
              <article key={batch.id} style={{ borderTop: "1px solid #edf0ec", padding: "14px 0" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <div><strong>{money(batch.total_amount_cents, batch.currency)} · {label(batch.status)}</strong>
                    <p style={{ margin: "4px 0", color: "#637168", fontSize: 12 }}>Created {new Date(batch.created_at).toLocaleString()} · Method: {label(batch.payout_provider || "not selected")}</p>
                    <small style={{ color: "#637168" }}>Batch ID: {batch.id}</small>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {batch.status === "draft" ? <button className="button button-dark" type="button" disabled={!!working} onClick={() => void act(batch.id, "approve_batch", { batchId: batch.id })}>{working === batch.id ? "Approving…" : "Approve payout batch"}</button> : null}
                    {(["draft", "approved", "processing"].includes(batch.status)) ? <button className="button button-light" type="button" disabled={!!working} onClick={() => {
                      if (window.confirm("Cancel this batch? Confirm that no external contractor payments have been sent.")) {
                        void act(batch.id, "cancel_batch", { batchId: batch.id });
                      }
                    }}>Cancel unpaid batch</button> : null}
                  </div>
                </div>
              </article>
            ))}
          </section>

          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Held and completed earnings</h2>
            {data.earnings.filter(row => ["held", "paid", "reversed"].includes(row.status)).length === 0 ? <p style={{ color: "#637168" }}>No held or completed earnings to review.</p> :
              data.earnings.filter(row => ["held", "paid", "reversed"].includes(row.status)).map(row => (
                <article key={row.id} style={{ borderTop: "1px solid #edf0ec", padding: "12px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <strong>Order #{row.order_number ?? "—"} · {row.contractor_name} · {label(row.status)}</strong>
                    <strong>{money(row.amount_cents, row.currency)}</strong>
                  </div>
                  {row.held_reason ? <p style={{ margin: "5px 0", color: "#8a5b1d", fontSize: 12 }}>Hold reason: {row.held_reason}</p> : null}
                  {row.payout_reference ? <p style={{ margin: "5px 0", color: "#637168", fontSize: 12 }}>Payout reference: {row.payout_reference}</p> : null}
                  {row.failure_reason ? <p style={{ margin: "5px 0", color: "#8f3028", fontSize: 12 }}>Failure: {row.failure_reason}</p> : null}
                  {row.refunds?.length ? <p style={{ margin: "5px 0", color: "#8a5b1d", fontSize: 12 }}>Refund requests: {row.refunds.map(refund => `${refund.source}: ${label(refund.status)} (${money(refund.amount_cents)})`).join(" · ")}. Review contractor adjustments before releasing any held earning.</p> : null}
                </article>
              ))}
          </section>

          <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
            <h2 style={{ marginTop: 0 }}>Record external payout results</h2>
            <p style={{ color: "#637168", fontSize: 13 }}>For each scheduled earning, first send the payment through your approved external method. Then enter its exact reference here.</p>
            {data.earnings.filter(row => row.status === "scheduled" && row.payment_provider === "square").length === 0 ? <p style={{ color: "#637168" }}>No legacy Square external payouts are currently scheduled.</p> :
              data.earnings.filter(row => row.status === "scheduled" && row.payment_provider === "square").map(row => (
                <article key={row.id} style={{ borderTop: "1px solid #edf0ec", padding: "14px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div><strong>Order #{row.order_number ?? "—"} · {row.contractor_name}</strong><p style={{ margin: "4px 0", color: "#637168" }}>{money(row.amount_cents, row.currency)} · {label(row.payout_provider || "external payout")}</p></div>
                    <span>{label(row.status)}</span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10, marginTop: 10 }}>
                    <label style={{ display: "grid", gap: 5 }}><small>Exact external payout reference</small><input value={references[row.id] ?? ""} onChange={event => setReferences(current => ({ ...current, [row.id]: event.target.value }))} placeholder="Bank trace / check number" /></label>
                    <label style={{ display: "grid", gap: 5 }}><small>Failure reason (if not paid)</small><input value={failureReasons[row.id] ?? ""} onChange={event => setFailureReasons(current => ({ ...current, [row.id]: event.target.value }))} placeholder="Reason for failed payout" /></label>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                    <button className="button button-dark" type="button" disabled={!!working || !references[row.id]?.trim()} onClick={() => void act(row.id, "mark_paid", { earningId: row.id, payoutReference: references[row.id] })}>Record as paid</button>
                    <button className="button button-light" type="button" disabled={!!working || !failureReasons[row.id]?.trim()} onClick={() => void act(row.id, "mark_failed", { earningId: row.id, failureReason: failureReasons[row.id] })}>Record failed payout</button>
                  </div>
                </article>
              ))}
          </section>
        </>}
      </section>
    </main>
  );
}
