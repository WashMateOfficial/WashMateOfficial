"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function PayoutSettingsPage() {
  const [rate, setRate] = useState("2000");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch("/api/admin/payout-settings", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load settings.");
        setRate(String(data.commissionRateBps));
      })
      .catch((error) => setMessage(error instanceof Error ? error.message : "Could not load settings."))
      .finally(() => setLoaded(true));
  }, []);

  async function save() {
    setSaving(true); setMessage("");
    try {
      const response = await fetch("/api/admin/payout-settings", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commissionRateBps: Math.round(Number(rate) * 100) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save settings.");
      setMessage("Commission setting saved. New orders will use " + (data.commissionRateBps / 100).toFixed(2) + "%; existing orders keep their saved rate.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save settings.");
    } finally { setSaving(false); }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link></nav>
      <section className="wrap" style={{ maxWidth: 640, padding: "56px 20px 100px" }}>
        <span className="mini-label">ADMIN · PAYOUT POLICY</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Commission settings</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>Set the percentage of the laundry-service subtotal retained by WashMate. Distance fees, taxes, and tips are excluded. Each order keeps a snapshot of the rate used at checkout.</p>
        <label className="form-field" style={{ maxWidth: 260, marginTop: 22 }}>
          <span>WASHMATE COMMISSION (%)</span>
          <input type="number" min="0" max="90" step="0.01" value={(Number(rate) / 100).toString()} onChange={(event) => setRate(String(Math.round(Number(event.target.value) * 100)))} disabled={!loaded || saving} />
        </label>
        <p style={{ color: "#637168", fontSize: 13 }}>Washer service share: {(100 - Number(rate) / 100).toFixed(2)}% before Square processing fees.</p>
        <button className="button button-dark" type="button" disabled={!loaded || saving || !Number.isFinite(Number(rate))} onClick={() => void save()}>{saving ? "Saving…" : "Save commission"} <span>→</span></button>
        {message && <p role="status" style={{ marginTop: 16, color: "#52685a" }}>{message}</p>}
      </section>
    </main>
  );
}
