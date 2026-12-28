"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Status = {
  connected?: boolean;
  accountStatus?: string;
  transfersStatus?: string;
  transfersEnabled?: boolean;
  currentlyDue?: string[];
  pastDue?: string[];
  disabledReason?: string | null;
  error?: string;
};

export default function StripePayoutStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/washer/stripe/status", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Stripe payout status is unavailable.");
        if (active) setStatus(data as Status);
      })
      .catch((error) => {
        if (active) setStatus({ error: error instanceof Error ? error.message : "Stripe payout status is unavailable." });
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <section style={{ marginTop: 20, padding: 20, border: "1px solid #d8e3d9", borderRadius: 16, background: "#fff" }}>
      <strong>Stripe payout setup</strong>
      {loading ? <p role="status">Checking your Stripe account…</p> : status?.error ? (
        <p role="alert" style={{ color: "#9b2c2c", fontSize: 13 }}>{status.error}</p>
      ) : status?.transfersEnabled ? (
        <p role="status" style={{ color: "#23633d", fontSize: 13 }}>Your Stripe account is connected and transfers are enabled. Washer earnings still require completed orders and WashMate approval before payout.</p>
      ) : status?.connected ? (
        <>
          <p style={{ color: "#8a5b1d", fontSize: 13 }}>Stripe onboarding is incomplete or verification is still pending. Transfers are not enabled yet.</p>
          {status.currentlyDue?.length ? <p style={{ fontSize: 12, color: "#637168" }}>Information currently due: {status.currentlyDue.length} item(s).</p> : null}
          {status.disabledReason ? <p style={{ fontSize: 12, color: "#637168" }}>Stripe status: {status.disabledReason.replaceAll("_", " ")}.</p> : null}
          <Link className="button button-dark" href="/washer/stripe-onboarding">Continue Stripe setup <span>→</span></Link>
        </>
      ) : (
        <>
          <p style={{ color: "#637168", fontSize: 13 }}>Connect your Stripe account to receive approved washer earnings.</p>
          <Link className="button button-dark" href="/washer/stripe-onboarding">Set up Stripe payouts <span>→</span></Link>
        </>
      )}
    </section>
  );
}
