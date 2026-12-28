"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type CheckoutData = {
  orderNumber: number;
  subtotalCents: number;
  distanceFeeCents: number;
  taxCents: number;
  baseCents: number;
  tipOptions: Array<{ percent: number; amountCents: number }>;
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function StripeCheckout({ token }: { token: string }) {
  const [data, setData] = useState<CheckoutData | null>(null);
  const [tipCents, setTipCents] = useState(0);
  const [authorizationAccepted, setAuthorizationAccepted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/checkout/stripe?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Checkout could not be loaded.");
        if (active) setData(result as CheckoutData);
      })
      .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "Checkout could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  async function continueToStripe() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/checkout/stripe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, tipCents, authorizationAccepted: true, authorizedAmountCents: data ? data.baseCents + tipCents : null }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.url !== "string") throw new Error(result.error || "Stripe checkout could not be started.");
      window.location.assign(result.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Stripe checkout could not be started.");
      setBusy(false);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
      <section className="wrap" style={{ maxWidth: 680, padding: "60px 20px 100px" }}>
        <div style={{ background: "#fff", borderRadius: 24, padding: "clamp(24px, 5vw, 44px)", boxShadow: "0 18px 60px rgba(27,45,37,.08)" }}>
          <span className="mini-label">SECURE STRIPE CHECKOUT</span>
          <h1 style={{ margin: "14px 0", fontSize: "clamp(32px, 6vw, 48px)" }}>Confirm your order</h1>
          {loading ? <p>Loading your order…</p> : error && !data ? <p role="alert">{error}</p> : data ? <>
            <p style={{ color: "#637168" }}>Order #{data.orderNumber}</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "12px 16px", marginTop: 24 }}>
              <span>Laundry service</span><strong>{money(data.subtotalCents)}</strong>
              <span>Pickup and delivery distance</span><strong>{money(data.distanceFeeCents)}</strong>
              {data.taxCents > 0 ? <><span>Tax</span><strong>{money(data.taxCents)}</strong></> : null}
            </div>
            <div style={{ marginTop: 26, paddingTop: 20, borderTop: "1px solid #e5ebe6" }}>
              <strong>Optional washer tip</strong>
              <p style={{ color: "#637168", fontSize: 13, lineHeight: 1.5 }}>Every dollar of your tip goes to the washer. WashMate does not keep any portion of it.</p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                {data.tipOptions.map((option) => (
                  <button key={option.percent} type="button" className={tipCents === option.amountCents ? "button button-dark" : "button button-light"} onClick={() => { setTipCents(option.amountCents); setAuthorizationAccepted(false); }} disabled={busy}>
                    {option.percent === 0 ? "No tip" : `${option.percent}% · ${money(option.amountCents)}`}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, marginTop: 28, paddingTop: 20, borderTop: "1px solid #e5ebe6", fontSize: 19 }}>
              <strong>Total</strong><strong>{money(data.baseCents + tipCents)}</strong>
            </div>
            {error ? <p role="alert" style={{ color: "#a33b31" }}>{error}</p> : null}
            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 24, padding: 16, border: "1px solid #dce5de", borderRadius: 12, lineHeight: 1.5, cursor: "pointer" }}>
              <input type="checkbox" checked={authorizationAccepted} onChange={(event) => setAuthorizationAccepted(event.target.checked)} disabled={busy} style={{ marginTop: 4, flex: "0 0 auto" }} />
              <span>I authorize WashMate to submit this order for payment of <strong>{money(data.baseCents + tipCents)}</strong> through Stripe. I have reviewed the amount above. I understand payment is not completed until I confirm the charge on Stripe&apos;s secure payment page.</span>
            </label>
            <button className="button button-dark" type="button" disabled={busy || !authorizationAccepted} onClick={() => void continueToStripe()} style={{ width: "100%", marginTop: 18 }}>
              {busy ? "Opening secure checkout…" : `Authorize ${money(data.baseCents + tipCents)} & continue`}
            </button>
            <p style={{ color: "#78857d", fontSize: 12, lineHeight: 1.5, marginTop: 16 }}>Your authorization is recorded with the exact order total. Stripe will display the payment method and require its final payment confirmation. WashMate never receives or stores your full card number.</p>
          </> : null}
        </div>
      </section>
    </main>
  );
}
