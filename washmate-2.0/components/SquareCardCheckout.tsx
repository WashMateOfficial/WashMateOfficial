"use client";

import { useEffect, useRef, useState } from "react";

type CheckoutIntent = {
  orderId: string;
  orderNumber: number;
  amountCents: number;
  squareApplicationId: string;
  squareLocationId: string;
  squareEnvironment: "sandbox" | "production";
};
type Billing = {
  firstName: string; lastName: string; email: string; phone: string;
  address: string; unit?: string; city: string; state: string; zip: string;
};
type SquareCard = {
  attach: (selector: string) => Promise<void>;
  tokenize: (details: Record<string, unknown>) => Promise<{ status: string; token?: string; verificationToken?: string; errors?: unknown[] }>;
  destroy?: () => Promise<void>;
};
declare global {
  interface Window {
    Square?: { payments: (applicationId: string, locationId: string) => { card: () => Promise<SquareCard> } };
  }
}

export default function SquareCardCheckout({ intent, billing, checkoutToken, platform }: { intent: CheckoutIntent; billing: Billing; checkoutToken?: string; platform?: "web" | "mobile" }) {
  const cardRef = useRef<SquareCard | null>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const scriptUrl = intent.squareEnvironment === "production"
      ? "https://web.squarecdn.com/v1/square.js"
      : "https://sandbox.web.squarecdn.com/v1/square.js";

    const initialize = async () => {
      if (!window.Square) throw new Error("Square's secure card form did not load. Please refresh and try again.");
      const payments = window.Square.payments(intent.squareApplicationId, intent.squareLocationId);
      const card = await payments.card();
      await card.attach("#washmate-square-card");
      if (!active) {
        await card.destroy?.();
        return;
      }
      cardRef.current = card;
      setReady(true);
    };

    let script = document.querySelector<HTMLScriptElement>('script[data-washmate-square="true"]');
    if (script && window.Square) {
      void initialize().catch((e) => active && setError(e instanceof Error ? e.message : "Card form could not be initialized."));
    } else if (script) {
      script.addEventListener("load", () => { void initialize().catch((e) => active && setError(e instanceof Error ? e.message : "Card form could not be initialized.")); }, { once: true });
      script.addEventListener("error", () => active && setError("Square's secure card form could not be loaded."), { once: true });
    } else {
      script = document.createElement("script");
      script.src = scriptUrl;
      script.async = true;
      script.dataset.washmateSquare = "true";
      script.onload = () => { void initialize().catch((e) => active && setError(e instanceof Error ? e.message : "Card form could not be initialized.")); };
      script.onerror = () => active && setError("Square's secure card form could not be loaded.");
      document.head.appendChild(script);
    }

    return () => {
      active = false;
      const currentCard = cardRef.current;
      if (currentCard?.destroy) void currentCard.destroy().catch(() => undefined);
      cardRef.current = null;
    };
  }, [intent.squareApplicationId, intent.squareLocationId, intent.squareEnvironment]);

  async function pay() {
    const card = cardRef.current;
    if (!card || loading) return;
    setLoading(true);
    setError("");
    try {
      const tokenResult = await card.tokenize({
        amount: (intent.amountCents / 100).toFixed(2),
        billingContact: {
          givenName: billing.firstName,
          familyName: billing.lastName,
          email: billing.email,
          phone: billing.phone,
          addressLines: [billing.address, billing.unit].filter(Boolean),
          city: billing.city,
          state: billing.state.trim().toUpperCase() === "MISSOURI" ? "MO" : billing.state.trim().toUpperCase() === "KANSAS" ? "KS" : billing.state.trim().toUpperCase(),
          postalCode: billing.zip,
          countryCode: "US",
        },
        currencyCode: "USD",
        intent: "CHARGE",
        customerInitiated: true,
        sellerKeyedIn: false,
      });
      if (tokenResult.status !== "OK" || !tokenResult.token) {
        throw new Error("Your card could not be verified. Please check the details and try again.");
      }
      const response = await fetch("/api/checkout/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intent.orderId,
          sourceId: tokenResult.token,
          verificationToken: tokenResult.verificationToken,
          checkoutToken,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 202) throw new Error(result.error || "Square could not process this payment.");
      window.location.assign("/checkout/success?order_id=" + encodeURIComponent(intent.orderId) + (checkoutToken ? "&checkout_token=" + encodeURIComponent(checkoutToken) : "") + (platform === "mobile" ? "&platform=mobile" : ""));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Payment could not be completed. Please try again.");
      setLoading(false);
    }
  }

  return (
    <section style={{ marginTop: 24, padding: 22, border: "1px solid #cbdccf", borderRadius: 16, background: "#fff" }}>
      <span className="mini-label">SECURE SQUARE CHECKOUT</span>
      <h2 style={{ margin: "8px 0" }}>Complete your payment</h2>
      <p style={{ color: "#637168", fontSize: 13 }}>{"Order #" + intent.orderNumber + " · Total $" + (intent.amountCents / 100).toFixed(2) + " USD"}</p>
      <div id="washmate-square-card" style={{ minHeight: 90, margin: "18px 0" }} />
      {!ready && !error && <p role="status" style={{ color: "#637168", fontSize: 13 }}>Loading secure card form…</p>}
      {error && <p role="alert" style={{ color: "#8f3028", fontSize: 13 }}>{error}</p>}
      <button className="button button-dark" type="button" disabled={!ready || loading} onClick={() => void pay()}>
        {loading ? "Processing securely…" : "Pay $" + (intent.amountCents / 100).toFixed(2)} <span>→</span>
      </button>
      <p style={{ marginTop: 12, color: "#718077", fontSize: 12, lineHeight: 1.5 }}>Your card details are entered directly into Square’s secure payment form. WashMate does not receive or store your card number or security code. Do not submit payment twice if the page is still confirming your order.</p>
    </section>
  );
}
