"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { trackGA4Event } from "@/lib/analytics";

type PaymentResult = { paymentStatus?: string; orderStatus?: string; confirmed?: boolean; manualReview?: boolean; pickupWindowStart?: string | null; pickupWindowEnd?: string | null; orderNumber?: string | number | null; totalCents?: number | null; error?: string };

export default function CheckoutSuccessPage() {
  const [result, setResult] = useState<PaymentResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileReturnUrl, setMobileReturnUrl] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    const orderId = params.get("order_id");
    const checkoutToken = params.get("checkout_token");
    const platform = params.get("platform") === "mobile" ? "mobile" : "web";
    if (platform === "mobile" && (sessionId || orderId)) {
      const key = orderId ? "order_id=" + encodeURIComponent(orderId) : "session_id=" + encodeURIComponent(sessionId ?? "");
      setMobileReturnUrl("washmate://checkout/success?" + key);
    }
    if (!sessionId && !orderId) { setResult({ error: "We could not find your order reference." }); setLoading(false); return; }
    let active = true;
    const verify = async () => {
      let lastResult: PaymentResult | null = null;
      let lastError = "";
      for (let attempt = 0; attempt < 8 && active; attempt += 1) {
        try {
          const statusUrl = orderId ? `/api/checkout/status?order_id=${encodeURIComponent(orderId)}${checkoutToken ? "&checkout_token=" + encodeURIComponent(checkoutToken) : ""}` : `/api/checkout/status?session_id=${encodeURIComponent(sessionId ?? "")}`;
          const response = await fetch(statusUrl, { cache: "no-store" });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Payment status is unavailable.");
          lastResult = data as PaymentResult;
          if (lastResult.confirmed || lastResult.manualReview) break;
        } catch (error) {
          lastError = error instanceof Error ? error.message : "Payment status is unavailable.";
        }
        if (attempt < 7 && active) await new Promise(resolve => window.setTimeout(resolve, 1500));
      }
      if (active && lastResult?.confirmed && lastResult.orderNumber != null && Number.isFinite(Number(lastResult.totalCents))) {
        trackGA4Event("purchase", {
          transaction_id: String(lastResult.orderNumber),
          value: Number(lastResult.totalCents) / 100,
          currency: "USD",
          platform,
          payment_provider: "square",
        });
      }
      if (active) setResult(lastResult ?? { error: lastError || "We could not retrieve your payment status." });
      if (active) setLoading(false);
    };
    void verify();
    return () => { active = false; };
  }, []);

  const paid = result?.confirmed === true;
  const pickupWindowLabel = result?.pickupWindowStart ? new Date(result.pickupWindowStart).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) + " – " + new Date(result.pickupWindowEnd ?? result.pickupWindowStart).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " CT" : null;
  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
      <section className="wrap" style={{ maxWidth: 680, padding: "72px 20px 110px" }}>
        <div style={{ background: "#fff", borderRadius: 24, padding: "clamp(28px, 6vw, 52px)", boxShadow: "0 18px 60px rgba(27,45,37,.08)" }}>
          <span className="mini-label">SECURE CHECKOUT</span>
          <h1 style={{ margin: "16px 0", fontSize: "clamp(34px, 6vw, 54px)" }}>{loading ? "Checking your payment…" : paid ? "Payment received." : "Checkout update"}</h1>
          {loading ? <p>We’re verifying your payment with Square. Please keep this page open for a moment.</p> :
            result?.manualReview ? <><p>Square confirmed your payment, but this order was cancelled or refunded before payment reconciliation finished. WashMate staff must review the payment and arrange any required refund. Please do not pay again.</p>{result?.orderNumber && <p><strong>Order reference: #{result.orderNumber}</strong></p>}{pickupWindowLabel && <p><strong>Requested pickup: {pickupWindowLabel}</strong></p>}<p>WashMate support will follow up at washmate56@gmail.com.</p></> :
            paid ? <><p>Square confirms your payment. WashMate is recording the payment and preparing your order confirmation.</p>{result?.orderNumber && <p><strong>Order reference: #{result.orderNumber}</strong></p>}{pickupWindowLabel && <p><strong>Pickup window: {pickupWindowLabel}</strong></p>}<p style={{ color: "#68766d", fontSize: 13, lineHeight: 1.6 }}>Your order is confirmed only after WashMate’s payment record is updated. If your account does not show the order shortly, contact washmate56@gmail.com and include the order reference.</p></> :
            <p>{result?.error || (result?.paymentStatus === "paid" ? "Square has received your payment. WashMate is still recording the order. Please refresh this page in a moment; do not pay again." : "We have not received a confirmed payment status. If you cancelled checkout, no order is confirmed. You can return to booking and try again.")}</p>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 26 }}><Link className="button button-dark" href="/account">Go to my account <span>→</span></Link><Link className="button button-light" href="/book">Return to booking</Link></div>
          {mobileReturnUrl && <div style={{ marginTop: 16 }}><a className="button button-light" href={mobileReturnUrl}>Return to WashMate app</a></div>}
        </div>
      </section>
    </main>
  );
}
