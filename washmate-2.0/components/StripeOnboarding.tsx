"use client";

import { useState } from "react";

export default function StripeOnboarding() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function startOnboarding() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/washer/stripe/account-session", {
        method: "POST",
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || typeof result.url !== "string" || !result.url.startsWith("https://")) {
        throw new Error(result.error || "Stripe onboarding could not be started.");
      }
      window.location.assign(result.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stripe onboarding could not be started.");
      setLoading(false);
    }
  }

  return (
    <section>
      <p>Stripe securely collects your identity and bank payout details. You will return to WashMate when you leave the onboarding flow. Returning does not necessarily mean Stripe has finished verifying your account.</p>
      {error ? <p role="alert" style={{ color: "#a33b31" }}>{error}</p> : null}
      <button className="button button-dark" type="button" onClick={() => void startOnboarding()} disabled={loading}>
        {loading ? "Opening secure Stripe onboarding…" : "Set up washer payouts"}
      </button>
    </section>
  );
}
