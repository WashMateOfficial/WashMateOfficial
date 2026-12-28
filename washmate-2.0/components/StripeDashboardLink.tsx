"use client";

import { useState } from "react";

export default function StripeDashboardLink() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function openDashboard() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/washer/stripe/dashboard-link", { method: "POST", cache: "no-store" });
      const data = await response.json();
      if (!response.ok || typeof data.url !== "string") throw new Error(data.error || "Stripe Express dashboard is not available yet.");
      window.location.assign(data.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stripe Express dashboard is not available yet.");
      setBusy(false);
    }
  }
  return (
    <div style={{ marginTop: 20 }}>
      <button className="button button-light" type="button" disabled={busy} onClick={() => void openDashboard()}>
        {busy ? "Opening Stripe…" : "Open Stripe Express dashboard"}
      </button>
      {error ? <p role="alert" style={{ color: "#a33b31", fontSize: 13 }}>{error}</p> : null}
    </div>
  );
}
