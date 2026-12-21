"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { trackAnalyticsEvent } from "../../lib/analytics";
import SquareCardCheckout from "@/components/SquareCardCheckout";
import { LAUNDRY_ADD_ON_REQUESTS, LAUNDRY_SERVICE_CATALOG, getLaundryService } from "@/lib/service-catalog";

type SquareCheckoutIntent = { orderId: string; orderNumber: number; paymentId: string; amountCents: number; serviceSubtotalCents: number; commissionCents: number; washerShareCents: number; commissionRateBps: number; squareApplicationId: string; squareLocationId: string; squareEnvironment: "sandbox" | "production" };
type CheckoutBilling = { firstName: string; lastName: string; email: string; phone: string; address: string; unit?: string; city: string; state: string; zip: string };

const serviceOptions = LAUNDRY_SERVICE_CATALOG.map((service) => ({
  value: service.id,
  label: service.shortName,
  description: service.description,
  price: service.customerPriceLabel,
  note: service.note,
  pricingMode: service.pricingMode,
}));

const BAG_ESTIMATES = [
  { value: "light", label: "Lightly filled", range: "10–12 lb", pounds: 11, detail: "Loose everyday clothes" },
  { value: "typical", label: "Typical full bag", range: "12–15 lb", pounds: 13.5, detail: "A normal mixed clothing load" },
  { value: "heavy", label: "Full / heavier bag", range: "15–16 lb", pounds: 15.5, detail: "More jeans, towels, or dense items" },
];



export default function BookingPage() {
  const [service, setService] = useState("wash-fold");
  const [bagCount, setBagCount] = useState("1");
  const [bagFill, setBagFill] = useState("typical");
  const [includesBedding, setIncludesBedding] = useState(false);
  const [includesComforter, setIncludesComforter] = useState(false);
  const [selectedAddOns, setSelectedAddOns] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutIntent, setCheckoutIntent] = useState<SquareCheckoutIntent | null>(null);
  const [checkoutBilling, setCheckoutBilling] = useState<CheckoutBilling | null>(null);
  const [checkoutError, setCheckoutError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [step, setStep] = useState(1);
  const [pickupDate, setPickupDate] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  const [pickupWindow, setPickupWindow] = useState("");
  const [fulfillmentDelayAccepted, setFulfillmentDelayAccepted] = useState(false);
  const [pickupWindows, setPickupWindows] = useState<{ start: string; end: string; remaining: number; available: boolean }[]>([]);
  const [windowsLoading, setWindowsLoading] = useState(false);
  const [windowsError, setWindowsError] = useState("");


  useEffect(() => {
    trackAnalyticsEvent("booking_started", { platform: "web" });
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("service");
    if (requested && LAUNDRY_SERVICE_CATALOG.some((item) => item.id === requested)) setService(requested);
    const zip = params.get("zip");
    if (zip) {
      const field = document.getElementById("zip") as HTMLInputElement | null;
      if (field) field.value = zip;
    }
  }, []);


  useEffect(() => {
    let active = true;
    setWindowsLoading(true);
    setWindowsError("");
    setPickupWindow("");
    fetch(`/api/pickup-windows?date=${encodeURIComponent(pickupDate)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Pickup availability is unavailable.");
        if (active) setPickupWindows(data.windows ?? []);
      })
      .catch((error) => {
        if (active) {
          setPickupWindows([]);
          setWindowsError(error instanceof Error ? error.message : "Pickup availability is unavailable.");
        }
      })
      .finally(() => { if (active) setWindowsLoading(false); });
    return () => { active = false; };
  }, [pickupDate]);

  const selectedService = useMemo(() => getLaundryService(service).shortName, [service]);
  const selectedServiceConfig = getLaundryService(service);

  useEffect(() => {
    trackAnalyticsEvent("booking_service_selected", { service_type: service });
  }, [service]);
  const selectedBagEstimate = BAG_ESTIMATES.find((item) => item.value === bagFill) ?? BAG_ESTIMATES[1];
  const estimatedPounds = Math.max(0, Number(bagCount) || 0) * selectedBagEstimate.pounds;
  const laundryEstimate = Math.max((selectedServiceConfig.minimumCents ?? 2500) / 100, estimatedPounds * ((selectedServiceConfig.pricePerPoundCents ?? 189) / 100));
  const estimatedPrice = selectedServiceConfig.pricingMode === "per-pound" ? laundryEstimate : null;
  const estimatedDistanceFee = 7.99;
  const estimatedTotal = estimatedPrice === null ? null : estimatedPrice + estimatedDistanceFee;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checkoutLoading) return;
    if (step === 1) {
      trackAnalyticsEvent("booking_details_completed", { platform: "web" });
      setStep(2);
      return;
    }
    setCheckoutError("");
    setNeedsSignIn(false);
    if (service !== "wash-fold" && service !== "mixed") {
      setCheckoutError("Bedding, bulky, delicate, and special-care loads need a custom quote before checkout. Please contact WashMate so we can confirm the price.");
      return;
    }
    if (!pickupDate || !pickupWindow) {
      setCheckoutError("Choose an available pickup date and two-hour window before continuing to secure checkout.");
      return;
    }
    if (!pickupDate || !pickupWindow) {
      setCheckoutError("Choose an available pickup date and two-hour window before continuing to secure checkout.");
      return;
    }
    if (!fulfillmentDelayAccepted) {
      setCheckoutError("Please confirm that you understand WashMate’s launch-period fulfillment notice before continuing.");
      return;
    }
    if (includesBedding || includesComforter) {
      setCheckoutError("Bedding, bulky items, and comforters need a custom quote. Please contact WashMate before booking.");
      return;
    }
    const form = event.currentTarget;
    const data = new FormData(form);
    setCheckoutLoading(true);
    let failureTracked = false;
    trackAnalyticsEvent("checkout_attempted", { platform: "web", service_type: service });
    try {
      const response = await fetch("/api/checkout/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceType: service,
          bagCount: Number(bagCount),
          bagFill,
          pickupDate,
          pickupWindowStart: pickupWindow,
          fulfillmentDelayAccepted,
          contact: {
            firstName: data.get("firstName"),
            lastName: data.get("lastName"),
            email: data.get("email"),
            phone: data.get("phone"),
          },
          pickup: {
            address: data.get("address"),
            unit: data.get("unit"),
            city: data.get("city"),
            state: data.get("state"),
            stateCode: String(data.get("state") ?? "").trim().toUpperCase() === "MISSOURI" ? "MO" : String(data.get("state") ?? "").trim().toUpperCase() === "KANSAS" ? "KS" : String(data.get("state") ?? "").trim().toUpperCase(),
            zip: data.get("zip"),
          },
          pickupNotes: data.get("pickupNotes"),
          laundryNotes: [String(data.get("laundryNotes") ?? ""), ...selectedAddOns.map((id) => LAUNDRY_ADD_ON_REQUESTS.find((item) => item.id === id)?.name).filter(Boolean).map((name) => `Requested add-on: ${name}`)].filter(Boolean).join("\\n"),
          includesBedding,
          includesComforter,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.orderId) {
        const failureCode = response.status === 401 ? "authentication_required"
          : response.status === 503 ? "checkout_configuration_or_service_unavailable"
          : response.status === 400 ? "booking_validation_failed"
          : response.status === 502 ? "payment_provider_unavailable"
          : "checkout_request_failed";
        trackAnalyticsEvent("checkout_failed", { platform: "web", service_type: service, failure_code: failureCode, http_status: response.status });
        failureTracked = true;
      }
      if (response.status === 401) {
        setNeedsSignIn(true);
        setCheckoutError("Sign in or create a WashMate customer account to continue. Your booking details will remain on this page.");
        return;
      }
      if (!response.ok || !result.orderId) throw new Error(result.error || "Secure checkout could not be started.");
      trackAnalyticsEvent("checkout_started", { service_type: service, order_number: result.orderNumber, payment_provider: "square" });
      setCheckoutBilling({
        firstName: String(data.get("firstName") ?? ""),
        lastName: String(data.get("lastName") ?? ""),
        email: String(data.get("email") ?? ""),
        phone: String(data.get("phone") ?? ""),
        address: String(data.get("address") ?? ""),
        unit: String(data.get("unit") ?? ""),
        city: String(data.get("city") ?? ""),
        state: String(data.get("state") ?? ""),
        zip: String(data.get("zip") ?? ""),
      });
      setCheckoutIntent(result as SquareCheckoutIntent);
    } catch (error) {
      if (!failureTracked) trackAnalyticsEvent("checkout_failed", { platform: "web", service_type: service, failure_code: "network_or_unexpected_error" });
      setCheckoutError(error instanceof Error ? error.message : "We could not start checkout. Please try again.");
    } finally {
      setCheckoutLoading(false);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/">← Back to home</Link>
      </nav>

      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> YOUR FRESH START BEGINS HERE</span>
        <h1>Let’s make laundry<br /><em>the easy part.</em></h1>
        <p>Tell us a little about your load and where to find you. We’ll use these details to prepare your service request.</p>
        <div className="booking-progress"><span className="progress-active" /><span className={step === 2 ? "progress-active" : ""} /><span /><small>{step === 1 ? "STEP 1 OF 2 · YOUR DETAILS" : "STEP 2 OF 2 · YOUR ESTIMATE"}</small></div>
      </section>

      <section className="booking-form-wrap wrap">
        <form className="customer-form" style={checkoutIntent ? { display: "none" } : undefined} onSubmit={handleSubmit}>
          <section className="form-section">
            <div className="form-section-heading"><span>01</span><div><h2>Your contact details</h2><p>How can your laundry pro reach you?</p></div></div>
            <div className="form-grid">
              <label className="form-field"><span>FIRST NAME *</span><input name="firstName" autoComplete="given-name" placeholder="First name" required /></label>
              <label className="form-field"><span>LAST NAME *</span><input name="lastName" autoComplete="family-name" placeholder="Last name" required /></label>
              <label className="form-field"><span>EMAIL ADDRESS *</span><input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
              <label className="form-field"><span>PHONE NUMBER *</span><input name="phone" type="tel" autoComplete="tel" placeholder="(555) 555-0123" required /></label>
            </div>
          </section>

          <section className="form-section">
            <div className="form-section-heading"><span>02</span><div><h2>Pickup address</h2><p>Where should we plan to pick up your laundry?</p></div></div>
            <div className="form-grid">
              <label className="form-field full-field"><span>STREET ADDRESS *</span><input name="address" autoComplete="address-line1" placeholder="Street address" required /></label>
              <label className="form-field"><span>APARTMENT / UNIT</span><input name="unit" placeholder="Apt, suite, unit (optional)" /></label>
              <label className="form-field"><span>CITY *</span><input name="city" autoComplete="address-level2" placeholder="City" required /></label>
              <label className="form-field"><span>STATE *</span><input name="state" autoComplete="address-level1" placeholder="State (MO or KS)" required /></label>
              <label className="form-field"><span>ZIP CODE *</span><input id="zip" name="zip" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} placeholder="5-digit ZIP code" required /></label>
              <label className="form-field full-field"><span>PICKUP NOTES</span><textarea name="pickupNotes" rows={3} placeholder="Gate code, where to leave the laundry, or other helpful details (optional)" /></label>
            </div>
            <p style={{ margin: "8px 0 0", color: "#69756d", fontSize: 12 }}>Enter your complete pickup address. WashMate will check service-area availability before checkout.</p>
          </section>

          {step === 2 && <section className="form-section">
            <div className="form-section-heading"><span>03</span><div><h2>Tell us about your laundry</h2><p>Choose the type of service and approximate load size.</p></div></div>
            <div className="form-field" style={{ marginTop: 20, padding: 18, border: "1px solid #dfe8df", borderRadius: 14, background: "#fbfcf8" }}>
              <span>PICKUP DATE &amp; TWO-HOUR WINDOW *</span>
              <p style={{ margin: "7px 0 12px", color: "#66756c", fontSize: 13 }}>Choose a date and an available pickup window. Times are shown in Central Time.</p>
              <label className="form-field" style={{ maxWidth: 260 }}>
                <span>PICKUP DATE</span>
                <input type="date" value={pickupDate} min={new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())} onChange={(event) => setPickupDate(event.target.value)} required />
              </label>
              {windowsLoading ? <p role="status">Checking available pickup windows…</p> : windowsError ? <p role="alert" style={{ color: "#8f3028" }}>{windowsError}</p> : (
                <div className="service-choice-grid" style={{ marginTop: 12 }}>
                  {pickupWindows.map((slot) => {
                    const normalizedStart = slot.start.slice(0, 5);
                    const startLabel = new Date(`2000-01-01T${slot.start}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
                    const endLabel = new Date(`2000-01-01T${slot.end}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
                    return <label key={slot.start} className={pickupWindow === normalizedStart && slot.available ? "choice-card choice-selected" : "choice-card"} style={{ opacity: slot.available ? 1 : 0.5 }}>
                      <input type="radio" name="pickupWindow" value={normalizedStart} checked={pickupWindow === normalizedStart} disabled={!slot.available} onChange={() => setPickupWindow(normalizedStart)} />
                      <span className="choice-radio" />
                      <span className="choice-label">{startLabel}–{endLabel} · {slot.available ? `${slot.remaining} spots left` : "Full or unavailable"}</span>
                    </label>;
                  })}
                </div>
              )}
            </div>
            <div style={{ marginTop: 16, padding: 16, border: "1px solid #d8c69b", borderRadius: 12, background: "#fffaf0" }}>
              <span className="mini-label">WASHMATE LAUNCH-PERIOD SCHEDULING NOTICE</span>
              <p style={{ margin: "8px 0", color: "#594a2d", lineHeight: 1.6, fontSize: 13 }}>
                WashMate is a new service and is still onboarding and training local washers. During this launch period, your first order may take longer than usual if washer availability is limited. We will keep you informed if fulfillment is delayed. Orders will be completed within a maximum of 14 calendar days after the scheduled pickup date. If WashMate cannot complete your order within that period, you may cancel the uncompleted service and request a refund for the unfulfilled portion.
              </p>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 12, color: "#3f5948", fontSize: 13, lineHeight: 1.5 }}>
                <input type="checkbox" checked={fulfillmentDelayAccepted} onChange={(event) => setFulfillmentDelayAccepted(event.target.checked)} required style={{ marginTop: 3 }} />
                <span><strong>I understand and agree to continue.</strong> I acknowledge the possible launch-period delay and the 14-calendar-day maximum completion period.</span>
              </label>
            </div>
            <div className="form-field">
              <span>WHAT KIND OF LAUNDRY DO YOU HAVE? *</span>
              <div className="service-choice-grid">
                {serviceOptions.map((option) => <label className={service === option.value ? "choice-card choice-selected" : "choice-card"} key={option.value}>
                  <input type="radio" name="service" value={option.value} checked={service === option.value} onChange={() => { setService(option.value); if (option.value === "bedding" || option.value === "bulky") setIncludesBedding(true); }} />
                  <span className="choice-radio" />
                  <span className="choice-label" style={{ display: "grid", gap: 5 }}><strong>{option.label}</strong><small style={{ color: "#66756c", fontWeight: 400, lineHeight: 1.4 }}>{option.description}</small><small style={{ color: "#39765b", fontWeight: 700 }}>{option.price}</small>{option.note && <small style={{ color: "#8a6530" }}>{option.note}</small>}</span>
                </label>)}
              </div>
            </div>
            <div className="form-field" style={{ marginTop: 22, padding: 18, border: "1px solid #dfe8df", borderRadius: 14, background: "#fbfcf8" }}>
              <span>PICTURE GUIDE · HOW MANY 13-GALLON BAGS?</span>
              <p style={{ margin: "7px 0 14px", color: "#66756c", fontSize: 13, lineHeight: 1.5 }}>Choose the closest fill level. These are visual estimates for dry laundry—not a guaranteed scale weight.</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 10 }}>
                {BAG_ESTIMATES.map((estimate, index) => <label key={estimate.value} style={{ display: "grid", gap: 8, padding: 12, border: bagFill === estimate.value ? "2px solid #39765b" : "1px solid #dce5dc", borderRadius: 12, background: bagFill === estimate.value ? "#f0f7f0" : "white", cursor: "pointer" }}>
                  <input type="radio" name="bagFill" value={estimate.value} checked={bagFill === estimate.value} onChange={() => setBagFill(estimate.value)} />
                  <svg viewBox="0 0 100 104" role="img" aria-label={estimate.label + " laundry bag illustration"} style={{ width: "100%", height: 82 }}>
                    <path d={index === 0 ? "M27 20 L73 20 L68 91 Q50 97 32 91 Z" : index === 1 ? "M24 15 L76 15 L70 93 Q50 99 30 93 Z" : "M21 10 L79 10 L72 94 Q50 101 28 94 Z"} fill="#dce9df" stroke="#47735a" strokeWidth="3" strokeLinejoin="round"/>
                    <path d={index === 0 ? "M29 49 Q50 43 71 49 L68 89 Q50 95 32 89 Z" : index === 1 ? "M26 33 Q50 27 74 33 L70 91 Q50 97 30 91 Z" : "M23 19 Q50 13 77 19 L72 92 Q50 99 28 92 Z"} fill="#8db69a" opacity=".9"/>
                    <path d="M35 20 Q50 28 65 20" fill="none" stroke="#47735a" strokeWidth="3" strokeLinecap="round"/>
                    <path d="M38 8 Q50 16 62 8" fill="none" stroke="#47735a" strokeWidth="3" strokeLinecap="round"/>
                  </svg>
                  <strong style={{ fontSize: 13, color: "#243b30" }}>{estimate.label}</strong>
                  <strong style={{ color: "#39765b", fontSize: 17 }}>{estimate.range}</strong>
                  <small style={{ color: "#748178", lineHeight: 1.35 }}>{estimate.detail}</small>
                </label>)}
              </div>
              <label className="form-field" style={{ marginTop: 16, maxWidth: 220 }}><span>NUMBER OF BAGS</span><input type="number" min="1" max="20" step="1" value={bagCount} onChange={(event) => setBagCount(event.target.value)} required /></label>
              <div style={{ marginTop: 14, padding: 14, borderRadius: 10, background: "#eaf2eb", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: "#3f5948", fontSize: 13 }}>Estimated dry laundry weight</span><strong style={{ color: "#244c35", fontSize: 18 }}>{estimatedPounds.toFixed(1)} lb</strong>
              </div>
              <small style={{ display: "block", marginTop: 9, color: "#748178", lineHeight: 1.5 }}>Research-based rule of thumb: a full 13-gallon bag commonly falls around 10–15 lb; fuller/heavier examples may reach about 15–16 lb. Actual weight varies by fabric and packing. We confirm the scale weight before final pricing.</small>
            </div>
            <div className="load-requirements">
              <span className="mini-label">BULKY ITEM CHECK</span>
              <p>Help us match your order with a washer that has enough room.</p>
              <label className="equipment-check"><input type="checkbox" checked={includesBedding} onChange={(event) => setIncludesBedding(event.target.checked)} /><span><strong>This load includes bedding or large blankets</strong><small>Sheets, quilts, blankets, or bulky bedding.</small></span></label>
              <label className="equipment-check"><input type="checkbox" checked={includesComforter} onChange={(event) => setIncludesComforter(event.target.checked)} /><span><strong>This load includes one or more comforters</strong><small>We’ll require a washer that has specifically listed comforter capability.</small></span></label>
            </div>
            <div className="form-field" style={{ marginTop: 18 }}>
              <span>OPTIONAL CARE PREFERENCES</span>
              <p style={{ margin: "6px 0 10px", color: "#66756c", fontSize: 13 }}>These are requests, not automatic paid upgrades. The washer must confirm availability and any price before you approve it.</p>
              <div style={{ display: "grid", gap: 10 }}>
                {LAUNDRY_ADD_ON_REQUESTS.map((item) => <label key={item.id} className="equipment-check">
                  <input type="checkbox" checked={selectedAddOns.includes(item.id)} onChange={(event) => setSelectedAddOns((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
                  <span><strong>{item.name}</strong><small>{item.description}</small></span>
                </label>)}
              </div>
            </div>
            <label className="form-field"><span>ANYTHING ELSE WE SHOULD KNOW?</span><textarea name="laundryNotes" rows={3} placeholder="For example: two comforters, king-size bedding, stain treatment, fragrance preferences…" /></label>
            <div style={{ marginTop: 20, padding: 20, borderRadius: 14, border: "1px solid #cbdccf", background: "#f2f7f1" }}><span className="mini-label">YOUR ESTIMATED QUOTE</span><div style={{ display: "grid", gap: 9, marginTop: 12 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Estimated laundry</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Pickup & delivery distance fee</span><strong>From ${estimatedDistanceFee.toFixed(2)}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #d7e3d8", paddingTop: 12, fontSize: 18 }}><strong>Estimated total</strong><strong>{estimatedTotal === null ? "Custom quote" : `${estimatedTotal.toFixed(2)}+`}</strong></div></div><p style={{ margin: "12px 0 0", color: "#64756a", fontSize: 12, lineHeight: 1.55 }}>The pickup and delivery fee is currently $7.99. Checkout shows the estimated total and any applicable tax before you pay. WashMate’s platform commission is deducted from the washer’s settlement; it is not an added customer fee. Post-pickup weight adjustments are not automated in this version; WashMate will contact you before requesting any additional amount.</p></div>
          </section>}

          <div className="form-submit-row"><p><span>🔒</span> {step === 1 ? "Your details are used to prepare your estimate. No order or payment is created." : "You’ll pay securely through Square after a washer is assigned. Your order is confirmed only after payment verification."}</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>{step === 2 && <button className="button button-light" type="button" onClick={() => setStep(1)}>← Back</button>}<button className="button button-dark form-submit" type="submit" disabled={checkoutLoading}>{checkoutLoading ? "Preparing secure checkout…" : step === 1 ? "Continue to price estimate" : "Continue to secure checkout"} <span>→</span></button></div></div>{checkoutError && <div role="alert" style={{ color: "#8f3028", fontSize: 13, margin: "10px 0", padding: 14, border: "1px solid #e8c7c2", borderRadius: 10, background: "#fff8f6" }}><strong>Checkout didn’t open.</strong><p style={{ margin: "6px 0" }}>{checkoutError}</p><p style={{ margin: "6px 0" }}>Your booking details are still on this page. You can correct the issue and try secure checkout again. If it keeps happening, <Link href="/help" style={{ textDecoration: "underline", fontWeight: 700 }}>contact WashMate support</Link> and include the approximate time of your attempt. You have not been charged unless Square displayed and completed a payment.</p></div>}
            {needsSignIn && <Link href="/auth?mode=signin&next=%2Fbook" target="_blank" rel="noreferrer" style={{ display: "inline-block", margin: "0 0 12px", color: "#2878C8", fontWeight: 700 }}>Open sign-in in a new tab</Link>}
        </form>

        {checkoutIntent && checkoutBilling && <SquareCardCheckout intent={checkoutIntent} billing={checkoutBilling} />}

        <aside className="booking-summary">
          <span className="mini-label">YOUR REQUEST SO FAR</span>
          <h3>A little more room<br />in your day.</h3>
          <div className="summary-line"><span>Service</span><strong>{selectedService}</strong></div>
          <div className="summary-line"><span>Estimated bags</span><strong>{bagCount} × 13-gallon</strong></div><div className="summary-line"><span>Estimated dry weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div className="summary-line"><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div className="summary-line"><span>Estimated distance fee</span><strong>{step === 2 ? `From ${estimatedDistanceFee.toFixed(2)}` : "Calculated in estimate"}</strong></div><div className="summary-line"><span>Estimated total</span><strong>{step === 2 && estimatedTotal !== null ? `${estimatedTotal.toFixed(2)}+` : "Shown next"}</strong></div><div className="summary-line"><span>Bedding / bulky items</span><strong>{includesBedding || service === "bedding" || service === "bulky" ? "Included" : "Not selected"}</strong></div><div className="summary-line"><span>Comforter capability</span><strong>{includesComforter ? "Required" : "Not required"}</strong></div>
          <div className="summary-foot">Standard wash & fold and mixed everyday laundry are estimated at $1.89/lb with a $25 minimum, plus the current $7.99 pickup and delivery fee. WashMate’s platform commission is deducted from the washer’s service settlement; it is not added as a separate customer surcharge. Checkout shows any applicable tax before payment. Post-pickup weight adjustments are not automated in this version; WashMate will contact you before requesting any additional amount. Bedding, bulky, delicate, and special-care services require a custom laundry quote and a suitable available washer.</div>
          <div className="summary-art">✳</div>
        </aside>
      </section>

      {submitted && <div className="review-overlay" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <div className="review-card"><button className="review-close" type="button" onClick={() => setSubmitted(false)} aria-label="Close review">×</button><span className="mini-label">DETAILS READY TO REVIEW</span><h2 id="review-title">You’re one step closer.</h2><p>Your information passed the required-field checks in this preview.</p><div className="review-summary"><div><span>Selected service</span><strong>{selectedService}</strong></div><div><span>Estimated bag count</span><strong>{bagCount} × 13-gallon</strong></div><div><span>Estimated weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div><span>Starting distance fee</span><strong>${estimatedDistanceFee.toFixed(2)}</strong></div><div><span>Estimated total</span><strong>{estimatedTotal === null ? "Custom quote + distance fee" : `${estimatedTotal.toFixed(2)}+`}</strong></div><div><span>Bedding / bulky items</span><strong>{includesBedding ? "Included" : "Not selected"}</strong></div><div><span>Comforter capability needed</span><strong>{includesComforter ? "Yes" : "No"}</strong></div></div><p className="review-disclaimer">This is an estimate, not a submitted order. Laundry weight is confirmed at pickup. The $7.99 distance fee is included in the checkout estimate. WashMate’s commission is not an added customer fee. Any later price adjustment requires your approval. Payment is collected by Square; the order is confirmed after Square verifies payment.</p><p style={{ margin: "14px 0", color: "#53675a", fontSize: 13, lineHeight: 1.55 }}>You can view and adjust this estimate without an account. A WashMate account will be required before you submit an actual order.</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}><Link className="button button-dark" href="/auth?next=%2Fbook">Sign in to continue <span>→</span></Link><button className="button button-light" type="button" onClick={() => setSubmitted(false)}>Back to edit details</button></div></div>
      </div>}
    </main>
  );
}