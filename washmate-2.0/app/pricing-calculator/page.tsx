"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number.isFinite(value) ? value : 0);
const numeric = (value: string, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export default function PricingCalculatorPage() {
  const [bags, setBags] = useState("1");
  const [bagPrice, setBagPrice] = useState("25");
  const [washerShare, setWasherShare] = useState("80");
  const [deliveryFee, setDeliveryFee] = useState("5");
  const [driverPayout, setDriverPayout] = useState("5");
  const [processingPercent, setProcessingPercent] = useState("2.9");
  const [processingFixed, setProcessingFixed] = useState("0.30");
  const [washerCostPerBag, setWasherCostPerBag] = useState("4.50");
  const [platformOtherCost, setPlatformOtherCost] = useState("0.50");
  const [estimatedPoundsPerBag, setEstimatedPoundsPerBag] = useState("14");

  const result = useMemo(() => {
    const bagCount = Math.max(0, Math.floor(numeric(bags)));
    const laundrySubtotal = bagCount * numeric(bagPrice);
    const delivery = numeric(deliveryFee);
    const customerTotal = laundrySubtotal + delivery;
    const providerRate = Math.min(100, numeric(washerShare)) / 100;
    const washerGross = laundrySubtotal * providerRate;
    const platformGross = laundrySubtotal - washerGross;
    const cardFee = customerTotal * numeric(processingPercent) / 100 + numeric(processingFixed);
    const washerOperatingCost = bagCount * numeric(washerCostPerBag);
    const washerEstimatedNet = washerGross - washerOperatingCost;
    const deliveryMargin = delivery - numeric(driverPayout);\n    const platformContribution = platformGross + deliveryMargin - cardFee - numeric(platformOtherCost);
    const estimatedWeight = bagCount * numeric(estimatedPoundsPerBag);
    const effectiveRate = estimatedWeight > 0 ? laundrySubtotal / estimatedWeight : 0;
    return { bagCount, laundrySubtotal, delivery, customerTotal, washerGross, platformGross, cardFee, washerOperatingCost, washerEstimatedNet, platformContribution, deliveryMargin, estimatedWeight, effectiveRate };
  }, [bags, bagPrice, washerShare, deliveryFee, driverPayout, processingPercent, processingFixed, washerCostPerBag, platformOtherCost, estimatedPoundsPerBag]);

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
          <div style={{ fontSize: 10, letterSpacing: 1.8, fontWeight: 700, color: "#63816e" }}>BAG PRICING & PROVIDER ECONOMICS</div>
          <h1 style={{ fontSize: "clamp(34px, 6vw, 54px)", lineHeight: 1.05, letterSpacing: -2, margin: "12px 0" }}>A fair price. A fair payout.</h1>
          <p style={{ maxWidth: 680, lineHeight: 1.7, color: "#6d7c75", fontSize: 14 }}>Model WashMate’s proposed $25 standard-bag service, separate pickup and delivery pricing, and the initial 80/20 washer/platform split. These are planning estimates—not live checkout prices or provider payment instructions.</p>
        </header>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 18, alignItems: "start" }}>
          <section style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
            <h2 style={{ fontSize: 18, margin: "0 0 18px" }}>Order & pricing</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              {field("Number of standard bags", bags, setBags, "1")}
              {field("Price per standard bag ($)", bagPrice, setBagPrice)}
              {field("Washer share (%)", washerShare, setWasherShare, "1")}
              {field("Customer pickup / delivery fee ($)", deliveryFee, setDeliveryFee)}
              {field("Estimated pounds per bag (test only)", estimatedPoundsPerBag, setEstimatedPoundsPerBag, "0.5")}
            </div>
            <p style={{ color: "#7b8980", fontSize: 11, lineHeight: 1.6, margin: "14px 0 0" }}>Starting assumptions: $25 per bag, 80% to the washer, and a separate delivery fee. The pounds-per-bag input is only for comparing the flat price with per-pound market rates; it is not an approved bag weight limit.</p>
            <div style={{ height: 1, background: "#e7ebe5", margin: "22px 0" }} />
            <h2 style={{ fontSize: 18, margin: "0 0 18px" }}>Estimated costs</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              {field("Driver payout per order ($)", driverPayout, setDriverPayout)}
              {field("Washer operating cost per bag ($)", washerCostPerBag, setWasherCostPerBag)}
              {field("Card processing (%)", processingPercent, setProcessingPercent)}
              {field("Fixed processing fee ($)", processingFixed, setProcessingFixed)}
              {field("Other WashMate cost / order ($)", platformOtherCost, setPlatformOtherCost)}
            </div>
            <p style={{ color: "#7b8980", fontSize: 11, lineHeight: 1.6, margin: "14px 0 0" }}>Operating costs, card fees, and delivery costs are editable estimates. Replace them with actual washer costs, processor pricing, and route costs before finalizing prices.</p>
          </section>

          <section style={{ display: "grid", gap: 14 }}>
            <div style={{ background: "#19352f", color: "white", borderRadius: 10, padding: 22 }}>
              <div style={{ color: "#b5cabb", fontSize: 10, letterSpacing: 1.4, fontWeight: 700 }}>CUSTOMER PAYS</div>
              <div style={{ fontSize: 42, letterSpacing: -1.5, fontWeight: 700, margin: "8px 0" }}>{money(result.customerTotal)}</div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#d7e2d9", paddingTop: 12, borderTop: "1px solid #456257" }}><span>Laundry ({result.bagCount} bag{result.bagCount === 1 ? "" : "s"})</span><strong>{money(result.laundrySubtotal)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#d7e2d9", marginTop: 8 }}><span>Pickup / delivery fee</span><strong>{money(result.delivery)}</strong></div>
            </div>
            <div style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Who earns what?</h2>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #e7ebe5" }}><span style={{ fontSize: 13 }}>Washer gross earnings</span><strong style={{ color: "#26734d" }}>{money(result.washerGross)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #e7ebe5" }}><span style={{ fontSize: 13 }}>Washer estimated costs</span><strong>{money(result.washerOperatingCost)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #e7ebe5" }}><span style={{ fontSize: 13 }}>Washer after estimated costs</span><strong>{money(result.washerEstimatedNet)}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0" }}><span style={{ fontSize: 13 }}>WashMate gross commission</span><strong>{money(result.platformGross)}</strong></div>
            </div>
            <div style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
              <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>WashMate contribution estimate</h2>
              <div style={{ fontSize: 34, fontWeight: 700, color: result.platformContribution >= 0 ? "#26734d" : "#b45339" }}>{money(result.platformContribution)}</div>
              <p style={{ color: "#6d7c75", fontSize: 11, lineHeight: 1.6, margin: "6px 0 14px" }}>After estimated card processing, driver payout, and other per-order costs.</p>
              <div style={{ display: "grid", gap: 8, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Gross commission</span><strong>{money(result.platformGross)}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Estimated card fee</span><strong>−{money(result.cardFee)}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Delivery fee margin (fee less driver payout)</span><strong>{money(result.deliveryMargin)}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Other WashMate cost</span><strong>−{money(numeric(platformOtherCost))}</strong></div>
              </div>
              <p style={{ color: "#7b8980", fontSize: 10, lineHeight: 1.5, margin: "14px 0 0" }}>This is not net profit. It excludes fixed overhead, insurance, refunds, taxes, chargebacks, marketing, and other operating expenses. Sales tax is not included and should be handled separately where applicable.</p>
            </div>
            <div style={{ background: "#fffefa", border: "1px solid #dfe5dd", borderRadius: 10, padding: 22 }}>
              <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Bag-weight comparison (estimate)</h2>
              <div style={{ fontSize: 26, fontWeight: 700 }}>{money(result.effectiveRate)} per lb</div>
              <p style={{ color: "#6d7c75", fontSize: 11, lineHeight: 1.6, margin: "6px 0 0" }}>At an assumed {numeric(estimatedPoundsPerBag)} lb per bag ({result.estimatedWeight} lb total). We must weigh representative bags before setting a maximum fill or weight policy.</p>
            </div>
          </section>
        </div>
        <footer style={{ marginTop: 22, color: "#7b8980", fontSize: 11, lineHeight: 1.7 }}>Planning only · No customer charges or provider payouts are triggered here · Changes are not saved · $25 and the 80/20 split are approved starting assumptions, subject to operational and financial validation.</footer>
      </div>
    </main>
  );
}
