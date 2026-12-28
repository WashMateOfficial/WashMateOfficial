"use client";

import { useState } from "react";
import { loadConnectAndInitialize } from "@stripe/connect-js/pure";
import StripeDashboardLink from "@/components/StripeDashboardLink";

type CreateAccountResponse = {
  connected?: boolean;
  error?: string;
};

type AccountSessionResponse = {
  clientSecret?: string;
  error?: string;
};

export default function WasherStripeConnectSetup() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);

  async function startSetup() {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
      if (!publishableKey?.startsWith("pk_test_")) {
        throw new Error("WashMate's Stripe sandbox publishable key is not configured.");
      }

      const accountResponse = await fetch("/api/stripe/connect/create-account", { method: "POST" });
      const accountPayload = await accountResponse.json() as CreateAccountResponse;
      if (!accountResponse.ok) throw new Error(accountPayload.error || "We could not create your Stripe payout account.");

      const connect = loadConnectAndInitialize({
        publishableKey,
        fetchClientSecret: async () => {
          const sessionResponse = await fetch("/api/stripe/connect/account-session", { method: "POST" });
          const sessionPayload = await sessionResponse.json() as AccountSessionResponse;
          if (!sessionResponse.ok || !sessionPayload.clientSecret) {
            const message = sessionPayload.error || "We could not open Stripe's secure onboarding form.";
            setError(message);
            throw new Error(message);
          }
          return sessionPayload.clientSecret;
        },
      });
      const targets = [
        ["account-onboarding", "washmate-connect-onboarding"],
        ["notification-banner", "washmate-connect-notifications"],
        ["account-management", "washmate-connect-account-management"],
        ["payouts", "washmate-connect-payouts"],
      ] as const;

      for (const [componentName, elementId] of targets) {
        const container = document.getElementById(elementId);
        if (container) {
          container.replaceChildren(connect.create(componentName));
        }
      }
      setStarted(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stripe payout setup could not be started.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-10">
      <section className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Washer payouts</p>
        <h1 className="text-3xl font-bold tracking-tight">Connect your Stripe account</h1>
        <p className="text-slate-600">
          WashMate uses Stripe to verify your identity and deliver your washer earnings. You will complete
          setup securely through Stripe Express. Your bank details are entered directly with Stripe.
        </p>
        <p className="text-sm text-slate-600">
          WashMate releases an eligible transfer only after the order is confirmed delivered and any refund
          or dispute hold is cleared. Stripe controls the timing of the later bank payout.
        </p>
      </section>

      {!started && (
        <button
          type="button"
          onClick={startSetup}
          disabled={loading}
          className="rounded-lg bg-slate-900 px-5 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Connecting securely…" : "Start Stripe payout setup"}
        </button>
      )}

      {error && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {started && (
        <section className="space-y-5">
          <div id="washmate-connect-notifications" />
          <div id="washmate-connect-onboarding" />
          <div id="washmate-connect-account-management" />
          <div id="washmate-connect-payouts" />
          <StripeDashboardLink />
        </section>
      )}
    </main>
  );
}
