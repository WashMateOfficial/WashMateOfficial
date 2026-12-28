"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

type SavedPaymentMethod = {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
};

type CheckoutData = {
  orderNumber: number;
  subtotalCents: number;
  distanceFeeCents: number;
  taxCents: number;
  platformFeeCents: number;
  baseCents: number;
  tipOptions: Array<{ percent: number; amountCents: number }>;
  paymentMethod: SavedPaymentMethod | null;
  paymentStatus: string;
  orderStatus: string;
  publishableKey: string;
};

type StripeBrowser = {
  confirmCardPayment(clientSecret: string): Promise<{
    error?: { message?: string };
    paymentIntent?: { status: string };
  }>;
};

declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeBrowser;
  }
}

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function loadStripeBrowser(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-washmate-stripe="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Secure card verification could not load.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/v3/";
    script.async = true;
    script.dataset.washmateStripe = "true";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Secure card verification could not load."));
    document.head.appendChild(script);
  });
}

export default function StripeCheckout({ token }: { token: string }) {
  const [data, setData] = useState<CheckoutData | null>(null);
  const [tipCents, setTipCents] = useState(0);
  const [authorizationAccepted, setAuthorizationAccepted] = useState(false);
  const [saveCardConsent, setSaveCardConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const authorizationIdRef = useRef("");

  useEffect(() => {
    let active = true;
    const setupState = new URLSearchParams(window.location.search).get("setup");
    const load = async () => {
      try {
        if (setupState === "success") {
          setMessage("Your card was added securely. We're confirming the saved card now…");
          for (let attempt = 0; attempt < 8 && active; attempt++) {
            const response = await fetch(`/api/checkout/stripe?token=${encodeURIComponent(token)}`, { cache: "no-store" });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Checkout could not be loaded.");
            if (!active) return;
            setData(result as CheckoutData);
            if (result.paymentStatus === "succeeded") {
              setMessage("Payment has already been received for this order. No further payment action is needed.");
              return;
            }
            if (result.paymentMethod) {
              setMessage("Your card is saved to your WashMate account. Review the total below and confirm when you're ready.");
              setSaveCardConsent(false);
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 1200));
          }
          if (active) setMessage("Your card setup was submitted. If it doesn't appear shortly, refresh this page before trying again.");
          return;
        }
        if (setupState === "cancelled") setMessage("Card setup was cancelled. No payment was taken.");
        const response = await fetch(`/api/checkout/stripe?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Checkout could not be loaded.");
        if (active) {
          setData(result as CheckoutData);
          if (result.paymentStatus === "succeeded") setMessage("Payment has already been received for this order. No further payment action is needed.");
        }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Checkout could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [token]);

  async function savePaymentMethod() {
    setBusy(true);
    setError("");
    setMessage("");
    setAuthorizationAccepted(false);
    authorizationIdRef.current = "";
    try {
      const response = await fetch("/api/checkout/stripe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action: "setup", saveCardConsent: true }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.url !== "string") throw new Error(result.error || "Secure card setup could not be started.");
      window.location.assign(result.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Secure card setup could not be started.");
      setBusy(false);
    }
  }

  async function authorizeAndPay() {
    if (!data?.paymentMethod) return;
    setBusy(true);
    setError("");
    setMessage("");
    if (!authorizationIdRef.current) authorizationIdRef.current = window.crypto.randomUUID();
    try {
      const totalCents = data.baseCents + tipCents;
      const response = await fetch("/api/checkout/stripe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          action: "pay",
          tipCents,
          authorizationAccepted: true,
          authorizedAmountCents: totalCents,
          authorizationId: authorizationIdRef.current,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Your payment could not be started.");

      if (result.status === "requires_action" && typeof result.clientSecret === "string") {
        await loadStripeBrowser();
        if (!data.publishableKey || !window.Stripe) throw new Error("Secure card verification is not configured for this staging checkout.");
        const stripe = window.Stripe(data.publishableKey);
        const confirmation = await stripe.confirmCardPayment(result.clientSecret);
        if (confirmation.error) throw new Error(confirmation.error.message || "Your bank could not verify this payment.");
        if (confirmation.paymentIntent?.status !== "succeeded" && confirmation.paymentIntent?.status !== "processing") {
          throw new Error("Your card verification is not complete. Please review the payment status before trying again.");
        }
        setMessage(confirmation.paymentIntent.status === "succeeded"
          ? "Payment confirmed by Stripe. WashMate is updating your order now."
          : "Your payment is processing. WashMate will update your order when Stripe confirms it.");
      } else if (result.status === "succeeded") {
        setMessage("Payment confirmed by Stripe. WashMate is updating your order now.");
      } else if (result.status === "processing") {
        setMessage("Your payment is processing. WashMate will update your order when Stripe confirms it.");
      } else {
        throw new Error("Stripe has not confirmed this payment yet. Please wait and refresh your order status before trying again.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your payment could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
      <section className="wrap" style={{ maxWidth: 680, padding: "60px 20px 100px" }}>
        <div style={{ background: "#fff", borderRadius: 24, padding: "clamp(24px, 5vw, 44px)", boxShadow: "0 18px 60px rgba(27,45,37,.08)" }}>
          <span className="mini-label">SECURE WASHMATE CHECKOUT</span>
          <h1 style={{ margin: "14px 0", fontSize: "clamp(32px, 6vw, 48px)" }}>Confirm your order</h1>
          {loading ? <p>Loading your order…</p> : error && !data ? <p role="alert">{error}</p> : data ? <>
            <p style={{ color: "#637168" }}>Order #{data.orderNumber}</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "12px 16px", marginTop: 24 }}>
              <span>Laundry service</span><strong>{money(data.subtotalCents)}</strong>
              {data.distanceFeeCents > 0 ? <><span>Pickup and delivery distance</span><strong>{money(data.distanceFeeCents)}</strong></> : null}
              {data.platformFeeCents > 0 ? <><span>WashMate service fee</span><strong>{money(data.platformFeeCents)}</strong></> : null}
              {data.taxCents > 0 ? <><span>Tax</span><strong>{money(data.taxCents)}</strong></> : null}
            </div>

            <div style={{ marginTop: 26, paddingTop: 20, borderTop: "1px solid #e5ebe6" }}>
              <strong>Optional washer tip</strong>
              <p style={{ color: "#637168", fontSize: 13, lineHeight: 1.5 }}>Every dollar of your tip goes to the washer. WashMate does not keep any portion of it.</p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                {data.tipOptions.map((option) => (
                  <button key={option.percent} type="button" className={tipCents === option.amountCents ? "button button-dark" : "button button-light"} onClick={() => { setTipCents(option.amountCents); setAuthorizationAccepted(false); authorizationIdRef.current = ""; }} disabled={busy}>
                    {option.percent === 0 ? "No tip" : `${option.percent}% · ${money(option.amountCents)}`}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, marginTop: 28, paddingTop: 20, borderTop: "1px solid #e5ebe6", fontSize: 19 }}>
              <strong>Total</strong><strong>{money(data.baseCents + tipCents)}</strong>
            </div>

            <div style={{ marginTop: 24, padding: 16, border: "1px solid #dce5de", borderRadius: 12 }}>
              <strong>Payment method</strong>
              {data.paymentMethod ? <>
                <p style={{ margin: "8px 0 12px", color: "#33483b" }}>
                  {data.paymentMethod.brand.charAt(0).toUpperCase() + data.paymentMethod.brand.slice(1)} ending in {data.paymentMethod.last4}
                  <span style={{ color: "#78857d", fontSize: 13 }}> · Expires {String(data.paymentMethod.expMonth).padStart(2, "0")}/{data.paymentMethod.expYear}</span>
                </p>
                <p style={{ color: "#637168", fontSize: 12, lineHeight: 1.5, margin: "0 0 12px" }}>This card is saved to your WashMate account. You&apos;ll confirm each order before it is charged.</p>
              </> : <p style={{ color: "#637168", fontSize: 13, lineHeight: 1.5 }}>Add a card securely through Stripe before confirming your order.</p>}
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 12, lineHeight: 1.5, cursor: "pointer" }}>
                <input type="checkbox" checked={saveCardConsent} onChange={(event) => setSaveCardConsent(event.target.checked)} disabled={busy || data.paymentStatus !== "pending"} style={{ marginTop: 4, flex: "0 0 auto" }} />
                <span>Save this card to my WashMate account for future checkouts. I understand WashMate will ask me to confirm each order&apos;s exact total before charging it.</span>
              </label>
              <button className="button button-light" type="button" disabled={busy || !saveCardConsent || data.paymentStatus !== "pending"} onClick={() => void savePaymentMethod()} style={{ width: "100%", marginTop: 14 }}>
                {busy ? "Opening secure card setup…" : data.paymentMethod ? "Change saved card" : "Add card to WashMate"}
              </button>
            </div>

            {error ? <p role="alert" style={{ color: "#a33b31" }}>{error}</p> : null}
            {message ? <p role="status" style={{ color: "#42634f", lineHeight: 1.5 }}>{message}</p> : null}

            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 24, padding: 16, border: "1px solid #dce5de", borderRadius: 12, lineHeight: 1.5, cursor: "pointer" }}>
              <input type="checkbox" checked={authorizationAccepted} onChange={(event) => setAuthorizationAccepted(event.target.checked)} disabled={busy || !data.paymentMethod || data.paymentStatus !== "pending"} style={{ marginTop: 4, flex: "0 0 auto" }} />
              <span>I authorize WashMate to charge my saved card ending in <strong>{data.paymentMethod?.last4 ?? "••••"}</strong> exactly <strong>{money(data.baseCents + tipCents)}</strong> for this order. I have reviewed the itemized total above.</span>
            </label>
            <button className="button button-dark" type="button" disabled={busy || !authorizationAccepted || !data.paymentMethod || data.paymentStatus !== "pending"} onClick={() => void authorizeAndPay()} style={{ width: "100%", marginTop: 18 }}>
              {data.paymentStatus === "succeeded" ? "Payment received" : busy ? "Confirming securely…" : `Confirm and pay ${money(data.baseCents + tipCents)}`}
            </button>
            <p style={{ color: "#78857d", fontSize: 12, lineHeight: 1.5, marginTop: 16 }}>Your card is stored by Stripe, not by WashMate. Your exact amount and authorization time are recorded. Washer earnings remain on hold until the order is completed and approved.</p>
          </> : null}
        </div>
      </section>
    </main>
  );
}
