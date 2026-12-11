"use client";


import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import MapLinks from "../components/MapLinks";
import { trackAnalyticsEvent } from "../../lib/analytics";

const serviceOptions = [
  { value: "wash-fold", label: "Everyday wash & fold" },
  { value: "bedding", label: "Bedding (sheets, blankets, comforters)" },
  { value: "bulky", label: "Bulky items (large or oversized loads)" },
  { value: "mixed", label: "Mixed load" },
  { value: "special", label: "Special care / delicate items" },
];

const loadSizes = [
  { value: "small", label: "Small", detail: "A few items or a light bag", priceCents: 2500 },
  { value: "medium", label: "Medium", detail: "About one regular laundry basket", priceCents: 3500 },
  { value: "large", label: "Large", detail: "A full hamper or two", priceCents: 4500 },
  { value: "extra-large", label: "Extra large", detail: "Multiple bags or oversized items", priceCents: null },
];

export default function BookingPage() {
  const [service, setService] = useState("wash-fold");
  const [loadSize, setLoadSize] = useState("medium");
  const [includesBedding, setIncludesBedding] = useState(false);
  const [includesComforter, setIncludesComforter] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pickupAddress, setPickupAddress] = useState("");

  useEffect(() => {
    trackAnalyticsEvent("booking_started", { platform: "web" });
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("service");
    if (requested && ["wash-fold", "bedding", "bulky", "mixed", "special"].includes(requested)) setService(requested);
    const zip = params.get("zip");
    if (zip) {
      const field = document.getElementById("zip") as HTMLInputElement | null;
      if (field) field.value = zip;
    }
  }, []);

  const selectedService = useMemo(() => serviceOptions.find((item) => item.value === service)?.label ?? "Everyday wash & fold", [service]);

  useEffect(() => {
    trackAnalyticsEvent("booking_service_selected", { service_type: service });
  }, [service]);
  const selectedLoad = useMemo(() => loadSizes.find((item) => item.value === loadSize) ?? loadSizes[1], [loadSize]);
  const selectedSize = selectedLoad.label;
  const estimatedPrice = selectedLoad.priceCents === null ? "Custom quote" : `${(selectedLoad.priceCents / 100).toFixed(2)}`;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    trackAnalyticsEvent("booking_review_opened", { service_type: service, load_size: loadSize, includes_bedding: includesBedding, includes_comforter: includesComforter });
    setSubmitted(true);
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
        <div className="booking-progress"><span className="progress-active" /><span /><span /><small>STEP 1 OF 3 · YOUR DETAILS</small></div>
      </section>

      <section className="booking-form-wrap wrap">
        <form className="customer-form" onSubmit={handleSubmit} onChange={(event) => { const data = new FormData(event.currentTarget); const parts = [data.get("address"), data.get("unit"), data.get("city"), data.get("state"), data.get("zip")].map((part) => String(part ?? "").trim()).filter(Boolean); setPickupAddress(parts.join(", ")); }}>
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
              <label className="form-field full-field"><span>STREET ADDRESS *</span><input name="address" autoComplete="street-address" placeholder="Street address" required /></label>
              <label className="form-field"><span>APARTMENT / UNIT</span><input name="unit" placeholder="Apt, suite, unit (optional)" /></label>
              <label className="form-field"><span>CITY *</span><input name="city" autoComplete="address-level2" placeholder="City" required /></label>
              <label className="form-field"><span>STATE *</span><input name="state" autoComplete="address-level1" placeholder="State" required /></label>
              <label className="form-field"><span>ZIP CODE *</span><input id="zip" name="zip" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} placeholder="5-digit ZIP code" required /></label>
              <label className="form-field full-field"><span>PICKUP NOTES</span><textarea name="pickupNotes" rows={3} placeholder="Gate code, where to leave the laundry, or other helpful details (optional)" /></label>
            </div>
            <MapLinks address={pickupAddress} label="MAP PREVIEW" helper="Check that the pickup address is complete and opens at the correct location. Your washer will use the confirmed pickup address for navigation once order dispatch is connected." />
          </section>

          <section className="form-section">
            <div className="form-section-heading"><span>03</span><div><h2>Tell us about your laundry</h2><p>Choose the type of service and approximate load size.</p></div></div>
            <div className="form-field">
              <span>WHAT KIND OF LAUNDRY DO YOU HAVE? *</span>
              <div className="service-choice-grid">
                {serviceOptions.map((option) => <label className={service === option.value ? "choice-card choice-selected" : "choice-card"} key={option.value}>
                  <input type="radio" name="service" value={option.value} checked={service === option.value} onChange={() => { setService(option.value); if (option.value === "bedding" || option.value === "bulky") setIncludesBedding(true); }} />
                  <span className="choice-radio" />
                  <span className="choice-label">{option.label}</span>
                </label>)}
              </div>
            </div>
            <div className="form-field load-size-field">
              <span>APPROXIMATE LOAD SIZE *</span>
              <div className="load-size-grid">
                {loadSizes.map((size) => <label className={loadSize === size.value ? "load-card load-selected" : "load-card"} key={size.value}>
                  <input type="radio" name="loadSize" value={size.value} checked={loadSize === size.value} onChange={() => setLoadSize(size.value)} />
                  <span className="load-card-title">{size.label}</span><small>{size.detail}</small>
                </label>)}
              </div>
            </div>
            <div className="load-requirements">
              <span className="mini-label">BULKY ITEM CHECK</span>
              <p>Help us match your order with a washer that has enough room.</p>
              <label className="equipment-check"><input type="checkbox" checked={includesBedding} onChange={(event) => setIncludesBedding(event.target.checked)} /><span><strong>This load includes bedding or large blankets</strong><small>Sheets, quilts, blankets, or bulky bedding.</small></span></label>
              <label className="equipment-check"><input type="checkbox" checked={includesComforter} onChange={(event) => setIncludesComforter(event.target.checked)} /><span><strong>This load includes one or more comforters</strong><small>We’ll require a washer that has specifically listed comforter capability.</small></span></label>
            </div>
            <label className="form-field"><span>ANYTHING ELSE WE SHOULD KNOW?</span><textarea name="laundryNotes" rows={3} placeholder="For example: two comforters, king-size bedding, stain treatment, fragrance preferences…" /></label>
          </section>

          <div className="form-submit-row"><p><span>🔒</span> Your information is only being entered into this preview. It is not sent to a provider or saved to an account yet.</p><button className="button button-dark form-submit" type="submit">Review my details <span>→</span></button></div>
        </form>

        <aside className="booking-summary">
          <span className="mini-label">YOUR REQUEST SO FAR</span>
          <h3>A little more room<br />in your day.</h3>
          <div className="summary-line"><span>Service</span><strong>{selectedService}</strong></div>
          <div className="summary-line"><span>Load size</span><strong>{selectedSize}</strong></div><div className="summary-line"><span>Temporary test estimate</span><strong>{estimatedPrice}</strong></div><div className="summary-line"><span>Bedding / bulky items</span><strong>{includesBedding || service === "bedding" || service === "bulky" ? "Included" : "Not selected"}</strong></div><div className="summary-line"><span>Comforter capability</span><strong>{includesComforter ? "Required" : "Not required"}</strong></div>
          <div className="summary-foot">Temporary testing prices only: Small $25, Medium $35, Large $45. Extra-large loads require a custom quote. No payment is collected and this is not a confirmed booking.</div>
          <div className="summary-art">✳</div>
        </aside>
      </section>

      {submitted && <div className="review-overlay" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <div className="review-card"><button className="review-close" type="button" onClick={() => setSubmitted(false)} aria-label="Close review">×</button><span className="mini-label">DETAILS READY TO REVIEW</span><h2 id="review-title">You’re one step closer.</h2><p>Your information passed the required-field checks in this preview.</p><div className="review-summary"><div><span>Selected service</span><strong>{selectedService}</strong></div><div><span>Estimated load size</span><strong>{selectedSize}</strong></div><div><span>Temporary test estimate</span><strong>{estimatedPrice}</strong></div><div><span>Bedding / bulky items</span><strong>{includesBedding ? "Included" : "Not selected"}</strong></div><div><span>Comforter capability needed</span><strong>{includesComforter ? "Yes" : "No"}</strong></div></div><p className="review-disclaimer">This is not a submitted order. The displayed price is temporary testing pricing only. No payment is collected, no provider is assigned, and no pickup is scheduled.</p><button className="button button-dark" type="button" onClick={() => setSubmitted(false)}>Back to edit details</button></div>
      </div>}
    </main>
  );
}
