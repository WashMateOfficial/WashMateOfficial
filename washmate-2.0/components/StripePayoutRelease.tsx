"use client";

import { useState } from "react";

type ReleaseResult = { earningId: string; status: string; transferId?: string; reason?: string };

export default function StripePayoutRelease() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<ReleaseResult[] | null>(null);

  async function release() {
    if (!window.confirm("Release approved Stripe sandbox transfers for delivered WashMate orders? This creates test-mode transfers only.")) return;
    setBusy(true);
    setError("");
    setResults(null);
    try {
      const response = await fetch("/api/admin/payouts/stripe/release", { method: "POST", cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Stripe payout release failed.");
      setResults(Array.isArray(data.results) ? data.results as ReleaseResult[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stripe payout release failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
      <span className="mini-label">STRIPE CONNECT · SANDBOX</span>
      <h2 style={{ margin: "8px 0" }}>Release approved washer transfers</h2>
      <p style={{ color: "#637168", lineHeight: 1.55 }}>
        This releases only approved earnings for delivered orders, after verifying the successful Stripe charge and the washer&apos;s active transfer capability.
        The staging server rejects live Stripe keys.
      </p>
      <button className="button button-dark" type="button" disabled={busy} onClick={() => void release()}>
        {busy ? "Checking and releasing…" : "Release eligible Stripe sandbox transfers"}
      </button>
      {error ? <p role="alert" style={{ color: "#a33b31", marginTop: 12 }}>{error}</p> : null}
      {results ? (
        <div style={{ display: "grid", gap: 8, marginTop: 16 }}>
          <strong>{results.length} earning record(s) processed</strong>
          {results.map((item) => (
            <div key={item.earningId} style={{ borderTop: "1px solid #edf0ec", paddingTop: 8, fontSize: 13 }}>
              <strong>{item.status.replaceAll("_", " ")}</strong>
              {item.transferId ? <span> · {item.transferId}</span> : null}
              {item.reason ? <p style={{ color: "#637168", margin: "4px 0" }}>{item.reason}</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
