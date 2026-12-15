"use client";

import { useEffect, useState } from "react";
import SquareCardCheckout from "@/components/SquareCardCheckout";

type Intent = {
  orderId: string;
  orderNumber: number;
  paymentId: string;
  amountCents: number;
  serviceSubtotalCents: number;
  commissionCents: number;
  commissionRateBps: number;
  squareApplicationId: string;
  squareLocationId: string;
  squareEnvironment: "sandbox" | "production";
};
type Billing = { firstName: string; lastName: string; email: string; phone: string; address: string; unit?: string; city: string; state: string; zip: string };

export default function SquareMobileCheckout({ token }: { token: string }) {
  const [intent, setIntent] = useState<Intent | null>(null);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/checkout/intent?token=" + encodeURIComponent(token), { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "This checkout link is no longer available.");
        if (active) {
          setIntent(data as Intent);
          setBilling(data.billing as Billing);
        }
      })
      .catch((caught) => active && setError(caught instanceof Error ? caught.message : "Checkout could not be loaded."))
    return () => { active = false; };
  }, [token]);

  if (error) return <main className="booking-page"><section className="wrap" style={{ maxWidth: 640, padding: "70px 20px" }}><h1>Checkout unavailable</h1><p>{error}</p><a className="button button-dark" href="/book">Return to booking</a></section></main>;
  if (!intent || !billing) return <main className="booking-page"><section className="wrap" style={{ maxWidth: 640, padding: "70px 20px" }}><p>Loading your secure Square checkout…</p></section></main>;

  return (
    <main className="booking-page">
      <section className="wrap" style={{ maxWidth: 640, padding: "56px 20px 100px" }}>
        <span className="mini-label">WASHMATE MOBILE CHECKOUT</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Complete your payment.</h1>
        <SquareCardCheckout intent={intent} billing={billing} checkoutToken={token} platform="mobile" />
      </section>
    </main>
  );
}
