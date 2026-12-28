"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number.isFinite(value) ? value : 0);
const numeric = (value: string, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export default function PricingCalculatorPage() {
  const [weight, setWeight] = useState("15");
  const [pricePerPound, setPricePerPound] = useState("2.79");
  const [minimumOrder, setMinimumOrder] = useState("35");
  const [deliveryFee, setDeliveryFee] = useState("5.99");
  const [distanceCompensation, setDistanceCompensation] = useState("5.99");
  const [processingPercent, setProcessingPercent] = useState("2.9");
  const [processingFixed, setProcessingFixed] = useState("0.30");
  const [washerOperatingCost, setWasherOperatingCost] = useState("0");
  const [platformOtherCost, setPlatformOtherCost] = useState("0.50");

  const result = useMemo(() => {
    const pounds = numeric(weight);
    const calculatedLaundry = pounds * numeric(pricePerPound);
    const laundrySubtotal = Math.max(calculatedLaundry, numeric(minimumOrder));
    const delivery = numeric(deliveryFee);
    const distancePaidToWasher = numeric(distanceCompensation);
    const customerTotal = laundrySubtotal + delivery;
    const washerServiceShare = Math.round(laundrySubtotal * 0.8 * 100) / 100;
    const washerGross = washerServiceShare + distancePaidToWasher;
    const platformGross = laundrySubtotal - washerServiceShare;
    const cardFee = customerTotal * numeric(processingPercent) / 100 + numeric(processingFixed);
    const washerCosts = numeric(washerOperatingCost);
    const washerEstimatedNet = washerGross - washerCosts;
    const platformContribution = platformGross - cardFee - numeric(platformOtherCost);
    const effectiveRate = pounds > 0 ? laundrySubtotal / pounds : 0;
    return { pounds, calculatedLaundry, laundrySubtotal, delivery, distancePaidToWasher, customerTotal, washerServiceShare, washerGross, platformGross, cardFee, washerCosts, washerEstimatedNet, platformContribution, effectiveRate };
  }, [weight, pricePerPound, minimumOrder, deliveryFee, distanceCompensation, processingPercent, processingFixed, washerOperatingCost, platformOtherCost]);

  const inputStyle: React.CSSProperties = { width: "100%", border: "1px solid #dfe5dd", borderRadius: 6, padding: "11px 12px", color: "#19352f", background: "#fffefa", font: "inherit" };
  const field = (label: string, value: string, set: (v: string) => void, step = "0.01") => (
    <label style={{ display: "grid", gap: 7, fontSize: 12, color: "#61736a", fontWeight: 600 }}>
      {label}
      <input type="number" min="0" step={step} value={value} onChange={e => set(e.target.value)} style={inputStyle} />
    </label>
  );

  return (
    <main style={{ minHeight: "100vh", background: "#f7f6ef", color: "#19352f", padding: "24px 16px 60px", fontFamily: '"DM Sans", Arial, sans-serif' }}>
      <div style={{ maxWidth: 1040, margin: "0 auto" }}>
        <nav style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 34 }}>
          <Link href="/" style={{ color: "#19352f", fontWeight: 700, textDecoration: "none" }}>← WashMate</Link>
          <span style={{ fontSize: 11, letterSpacing: 1.3, color: "#63816e", fontWeight: 700 }}>INTERNAL PLANNING TOOL</span>
        </nav>
        <header style={{ marginBottom: 26 }}>
          <div style={{ fontSize: 10, letterSpacing: 1.8, fontWeight: 700, color: "#63816e" }}>PER-POUND PRICING & PROVIDER ECONOMICS</div>
          <h1 style={{ fontSize: "clamp(34px, 6vw, 54px)", lineHeight: 1.05, letterSpacing: -2, margin: "12px 0" }}>A fair price. A fair payout.</h1>
          <p style={{ maxWidth: 680, lineHeight: 1.7, color: "#6d7c75", fontSize: 14 }}>Model WashMate’s proposed $2.79 per-pound price, $35 minimum laundry order, $5.99 pickup/delivery fee, and $27 washer payment per standard bag plus the pickup fee. Planning estimates only—not live checkout prices or provider payment instructions.</p>
        </header>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 18, alignItems: "start" }}>
          <section style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
            <h2 style={{ fontSize: 18, margin: "0 0 18px" }}>Order & pricing</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              {field("Laundry weight (lb)", weight, setWeight, "0.5")}
              {field("Price per pound ($)", pricePerPound, setPricePerPound)}
              {field("Minimum laundry order ($)", minimumOrder, setMinimumOrder)}
              {field("Customer pickup/delivery fee ($)", deliveryFee, setDeliveryFee)}
            </div>
            <p style={{ color: "#7b8980", fontSize: 11, lineHeight: 1.6, margin: "14px 0 0" }}>Laundry subtotal is the greater of weight × price per pound or the $35 minimum. The washer receives 80% of the laundry subtotal. Distance compensation is a separate pass-through amount and is not included in the 80/20 split.</p>
            <div style={{ height: 1, background: "#e7ebe5", margin: "22px 0" }} />
            <h2 style={{ fontSize: 18, margin: "0 0 18px" }}>Estimated costs</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              {field("Washer distance compensation ($)", distanceCompensation, setDistanceCompensation)}
              {field("Washer operating cost per order ($)", washerOperatingCost, setWasherOperatingCost)}
              {field("Card processing (%)", processingPercent, setProcessingPercent)}
              {field("Fixed processing fee ($)", processingFixed, setProcessingFixed)}
              {field("Other WashMate cost / order ($)", platformOtherCost, setPlatformOtherCost)}
            </div>
            <p style={{ color: "#7b8980", fontSize: 11, lineHeight: 1.6, margin: "14px 0 0" }}>Cost fields are editable planning assumptions. Washer operating cost defaults to $0 because actual supply, utility, and labor costs have not yet been measured. Confirm processor pricing and driver route costs before launch.</p>
          </section>

          <section style={{ display: "grid", gap: 14 }}>
            <div style={{ background: "#19352f", color: "white", borderRadius: 10, padding: 22 }}>
              <div style={{ color: "#b5cabb", fontSize: 10, letterSpacing: 1.4, fontWeight: 700 }}>CUSTOMER PAYS</div>
              <div style={{ fontSize: 42, letterSpacing: -1.5, fontWeight: 700, margin: "8px 0" }}>{money(result.customerTotal)}</div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#d7e2d9", paddingTop: 12, borderTop: "1px solid #456257" }}><span>Laundry ({result.pounds} lb)</span><strong>{money(result.laundrySubtotal)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#d7e2d9", marginTop: 8 }}><span>Pickup / delivery</span><strong>{money(result.delivery)}</strong></div>
            </div>
            <div style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Who earns what?</h2>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #e7ebe5" }}><span style={{ fontSize: 13 }}>Washer earnings (80% service share + distance)</span><strong style={{ color: "#26734d" }}>{money(result.washerGross)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #e7ebe5" }}><span style={{ fontSize: 13 }}>Washer estimated costs</span><strong>{money(result.washerCosts)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #e7ebe5" }}><span style={{ fontSize: 13 }}>Washer after entered costs</span><strong>{money(result.washerEstimatedNet)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0" }}><span style={{ fontSize: 13 }}>WashMate 20% service share</span><strong>{money(result.platformGross)}</strong></div>
            </div>
            <div style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
              <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>WashMate contribution estimate</h2>
              <div style={{ fontSize: 34, fontWeight: 700, color: result.platformContribution >= 0 ? "#26734d" : "#b45339" }}>{money(result.platformContribution)}</div>
              <p style={{ color: "#6d7c75", fontSize: 11, lineHeight: 1.6, margin: "6px 0 14px" }}>After estimated card processing and other WashMate per-order costs. Distance compensation is passed through to the washer.</p>
              <div style={{ display: "grid", gap: 8, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Gross commission</span><strong>{money(result.platformGross)}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Estimated card fee</span><strong>−{money(result.cardFee)}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Other WashMate cost</span><strong>−{money(numeric(platformOtherCost))}</strong></div>
              </div>
              <p style={{ color: "#7b8980", fontSize: 10, lineHeight: 1.5, margin: "14px 0 0" }}>This is not net profit. It excludes fixed overhead, insurance, refunds, taxes, chargebacks, marketing, and other operating expenses. Sales tax is not included and must be handled separately where applicable.</p>
            </div>
            <div style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
              <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Effective laundry price</h2>
              <div style={{ fontSize: 26, fontWeight: 700 }}>{money(result.effectiveRate)} per lb</div>
              <p style={{ color: "#6d7c75", fontSize: 11, lineHeight: 1.6, margin: "6px 0 0" }}>{result.calculatedLaundry < numeric(minimumOrder) ? "The minimum order applies to this load." : "Weight-based pricing applies to this load."} Delivery is excluded from the per-pound rate.</p>
            </div>
          </section>
        </div>
        <footer style={{ marginTop: 22, color: "#7b8980", fontSize: 11, lineHeight: 1.7 }}>Planning only · No customer charges or provider payouts are triggered here · Changes are not saved · Proposed starting model: $2.79/lb, $35 minimum, 80% of the laundry subtotal to the washer, 20% to WashMate, and separately disclosed distance compensation passed through to the washer. Validate actual operating and route costs before enabling live checkout.</footer>
      </div>
    </main>
  );
}
