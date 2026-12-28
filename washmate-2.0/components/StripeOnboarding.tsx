"use client";

import { useState } from "react";

export default function StripeOnboarding() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function beginOnboarding() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/washer/stripe/account-session", {
        method: "POST",
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.url !== "string" || !data.url.startsWith("https://")) {
        throw new Error(data.error || "Stripe onboarding is not available yet.");
      }
      window.location.assign(data.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stripe onboarding could not be started.");
      setBusy(false);
    }
  }

  return (
    <section>
      <p style={{ color: "#637168", lineHeight: 1.55 }}>
        Stripe securely collects your identity and payout bank details. WashMate never sees or stores your bank account or routing number.
      </p>
      <button className="button button-dark" type="button" disabled={busy} onClick={() => void beginOnboarding()}>
        {busy ? "Opening secure Stripe onboarding…" : "Continue to secure Stripe onboarding"}
      </button>
      {error ? <p role="alert" style={{ color: "#a33b31", marginTop: 12 }}>{error}</p> : null}
    </section>
  );
}
