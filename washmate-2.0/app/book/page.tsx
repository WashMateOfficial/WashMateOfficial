"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */


import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import MapLinks from "../components/MapLinks";
import MapPinPicker from "../components/MapPinPicker";
import { trackAnalyticsEvent } from "../../lib/analytics";

const serviceOptions = [
  { value: "wash-fold", label: "Everyday wash & fold" },
  { value: "bedding", label: "Bedding (sheets, blankets, comforters)" },
  { value: "bulky", label: "Bulky items (large or oversized loads)" },
  { value: "mixed", label: "Mixed load" },
  { value: "special", label: "Special care / delicate items" },
];

const METRO_SERVICE_COUNTIES: Record<string, string[]> = {
  MO: ["Bates", "Caldwell", "Cass", "Clay", "Clinton", "Jackson", "Lafayette", "Platte", "Ray"],
  KS: ["Johnson", "Leavenworth", "Linn", "Miami", "Wyandotte"],
};
const normalizeCounty = (value: string) => value.replace(/\s+county$/i, "").trim().toLowerCase();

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
  const [submitted, setSubmitted] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [step, setStep] = useState(1);
  const [pickupAddress, setPickupAddress] = useState("");
  const [addressSearch, setAddressSearch] = useState("");
  const [addressSuggestions, setAddressSuggestions] = useState<any[]>([]);
  const [addressLoading, setAddressLoading] = useState(false);
  const [addressMessage, setAddressMessage] = useState("");
  const [addressMenuOpen, setAddressMenuOpen] = useState(false);
  const [pickupCoordinates, setPickupCoordinates] = useState<{ lat: number; lon: number } | null>(null);
  const [pinAddressLabel, setPinAddressLabel] = useState("");
  const [pickupCounty, setPickupCounty] = useState("");
  const [pickupStateCode, setPickupStateCode] = useState("");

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

  useEffect(() => {
    const query = addressSearch.trim();
    if (query.length < 5) {
      setAddressSuggestions([]);
      setAddressMessage("");
      setAddressLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setAddressLoading(true);
      setAddressMessage("");
      try {
        const params = new URLSearchParams({ q: query, countrycode: "us", layer: "house", limit: "5", lang: "en" });
        const response = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, { signal: controller.signal, headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("Address suggestions are temporarily unavailable.");
        const data = await response.json();
        const matches = (data.features ?? []).filter((feature: any) => {
          const p = feature.properties ?? {};
          return p.countrycode === "US" && (p.housenumber || p.street);
        });
        setAddressSuggestions(matches);
        setAddressMessage(matches.length ? "" : "No close match found. You can still enter your address manually.");
      } catch (error) {
        if (!controller.signal.aborted) {
          setAddressSuggestions([]);
          setAddressMessage("Address suggestions are temporarily unavailable. You can enter your address manually.");
        }
      } finally {
        if (!controller.signal.aborted) setAddressLoading(false);
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [addressSearch]);

  function refreshAddressSearch() {
    const form = document.querySelector<HTMLFormElement>(".customer-form");
    if (!form) return;
    const data = new FormData(form);
    const parts = ["address", "city", "state", "zip"].map((key) => String(data.get(key) ?? "").trim()).filter(Boolean);
    setAddressSearch(parts.join(", "));
    setPickupCoordinates(null);
    setPinAddressLabel("");
    const full = ["address", "unit", "city", "state", "zip"].map((key) => String(data.get(key) ?? "").trim()).filter(Boolean);
    setPickupAddress(full.join(", "));
    setAddressMenuOpen(true);
  }

  function chooseAddress(feature: any) {
    const p = feature.properties ?? {};
    const form = document.querySelector<HTMLFormElement>(".customer-form");
    if (!form) return;
    const setField = (name: string, value: string) => {
      const field = form.elements.namedItem(name) as HTMLInputElement | null;
      if (field) {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    setField("address", [p.housenumber, p.street].filter(Boolean).join(" "));
    setField("city", p.city || p.district || p.locality || "");
    setField("state", p.state || "");
    setField("zip", p.postcode || "");
    setAddressSuggestions([]);
    setPickupCounty(p.county || "");
    setPickupStateCode((p.statecode || "").toUpperCase());
    const coordinates = feature.geometry?.coordinates;
    if (coordinates?.length === 2) setPickupCoordinates({ lat: coordinates[1], lon: coordinates[0] });
    setAddressMessage("Address suggestion selected. Please check the apartment/unit and confirm every detail.");
    setAddressMenuOpen(false);
    const parts = [p.housenumber, p.street, p.city || p.district || p.locality, p.state, p.postcode].filter(Boolean);
    setPickupAddress(parts.join(", "));
    setAddressSearch(parts.join(", "));
  }

  const selectedService = useMemo(() => serviceOptions.find((item) => item.value === service)?.label ?? "Everyday wash & fold", [service]);
  const countyInMetro = Boolean(pickupCounty && pickupStateCode && (METRO_SERVICE_COUNTIES[pickupStateCode] ?? []).some((county) => normalizeCounty(county) === normalizeCounty(pickupCounty)));
  const countyOutsideMetro = Boolean(pickupCounty && pickupStateCode && !countyInMetro);

  useEffect(() => {
    trackAnalyticsEvent("booking_service_selected", { service_type: service });
  }, [service]);
  const selectedBagEstimate = BAG_ESTIMATES.find((item) => item.value === bagFill) ?? BAG_ESTIMATES[1];
  const estimatedPounds = Math.max(0, Number(bagCount) || 0) * selectedBagEstimate.pounds;
  const laundryEstimate = Math.max(25, estimatedPounds * 1.89);
  const estimatedPrice = service === "wash-fold" || service === "mixed" ? laundryEstimate : null;
  const estimatedDistanceFee = 7.99;
  const estimatedTotal = estimatedPrice === null ? null : estimatedPrice + estimatedDistanceFee;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checkoutLoading) return;
    if (step === 1) {
      if (countyOutsideMetro) {
        setAddressMessage(`${pickupCounty} County, ${pickupStateCode} is outside WashMate’s planned 14-county Kansas City metro launch area. Please use an address within the launch area.`);
        setAddressMenuOpen(true);
        return;
      }
      trackAnalyticsEvent("booking_details_completed", { platform: "web" });
      setStep(2);
      return;
    }
    setCheckoutError("");
    if (service !== "wash-fold" && service !== "mixed") {
      setCheckoutError("Bedding, bulky, and special-care loads need a custom quote before checkout. Please contact WashMate so we can confirm the price.");
      return;
    }
    if (!pickupCounty || !pickupStateCode) {
      setCheckoutError("Please select one of the suggested pickup addresses so WashMate can verify your county before checkout.");
      setAddressMessage("Select a suggested address to verify your county and service-area eligibility.");
      setAddressMenuOpen(true);
      return;
    }
    const form = event.currentTarget;
    const data = new FormData(form);
    setCheckoutLoading(true);
    try {
      const response = await fetch("/api/checkout/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceType: service,
          bagCount: Number(bagCount),
          bagFill,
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
            stateCode: pickupStateCode,
            zip: data.get("zip"),
            county: pickupCounty,
          },
          coordinates: pickupCoordinates,
          pickupNotes: data.get("pickupNotes"),
          laundryNotes: data.get("laundryNotes"),
          includesBedding,
          includesComforter,
        }),
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.href = "/auth?mode=signup&next=%2Fbook";
        return;
      }
      if (!response.ok || !result.url) throw new Error(result.error || "Secure checkout could not be started.");
      trackAnalyticsEvent("checkout_started", { service_type: service, order_number: result.orderNumber });
      window.location.assign(result.url);
    } catch (error) {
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
              <label className="form-field full-field" style={{ position: "relative" }}><span>STREET ADDRESS *</span><input name="address" autoComplete="address-line1" placeholder="Start typing your street address" required onChange={refreshAddressSearch} onFocus={() => setAddressMenuOpen(true)} />{addressMenuOpen && (addressLoading || addressSuggestions.length > 0 || addressMessage) && <div role="listbox" aria-label="Address suggestions" style={{ position: "absolute", zIndex: 20, top: "100%", left: 0, right: 0, background: "#fff", border: "1px solid #d7e3d8", borderRadius: 10, boxShadow: "0 10px 30px rgba(20,40,25,.12)", overflow: "hidden" }}>{addressLoading && <div style={{ padding: 12, fontSize: 13, color: "#69756d" }}>Finding matching addresses…</div>}{addressSuggestions.map((feature, index) => { const p = feature.properties ?? {}; const primary = [p.housenumber, p.street].filter(Boolean).join(" "); const secondary = [p.city || p.district || p.locality, p.state, p.postcode].filter(Boolean).join(", "); return <button key={feature.properties?.osm_id ?? index} type="button" role="option" onClick={() => chooseAddress(feature)} style={{ display: "block", width: "100%", textAlign: "left", padding: 12, border: 0, borderBottom: "1px solid #edf1ed", background: "#fff", cursor: "pointer", color: "#243b30" }}><strong style={{ display: "block", fontSize: 14 }}>{primary || p.name}</strong><small style={{ color: "#69756d" }}>{secondary}</small></button>; })}{addressMessage && <div style={{ padding: 12, fontSize: 12, color: "#69756d" }}>{addressMessage}</div>}</div>}</label>
              <label className="form-field"><span>APARTMENT / UNIT</span><input name="unit" placeholder="Apt, suite, unit (optional)" /></label>
              <label className="form-field"><span>CITY *</span><input name="city" autoComplete="address-level2" placeholder="City" required onChange={refreshAddressSearch} /></label>
              <label className="form-field"><span>STATE *</span><input name="state" autoComplete="address-level1" placeholder="State" required onChange={refreshAddressSearch} /></label>
              <label className="form-field"><span>ZIP CODE *</span><input id="zip" name="zip" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} placeholder="5-digit ZIP code" required onChange={refreshAddressSearch} /></label>
              <label className="form-field full-field"><span>PICKUP NOTES</span><textarea name="pickupNotes" rows={3} placeholder="Gate code, where to leave the laundry, or other helpful details (optional)" /></label>
            </div>
            <p style={{ margin: "8px 0 0", color: "#69756d", fontSize: 12 }}>Suggestions are powered by OpenStreetMap data through Photon. They help match nearby addresses but are not USPS-certified. If your address is not listed, you can enter it manually.</p>
            {pickupCounty && pickupStateCode && <p role="status" style={{ margin: "10px 0 0", padding: 12, borderRadius: 10, background: countyInMetro ? "#edf5ee" : "#fff3e8", color: countyInMetro ? "#315b3d" : "#8a4b1c", fontSize: 13, lineHeight: 1.5 }}>{countyInMetro ? `Good news — ${pickupCounty} County, ${pickupStateCode} is inside WashMate’s planned Kansas City metro launch area. Pickup still depends on local washer and driver availability.` : `${pickupCounty} County, ${pickupStateCode} is outside WashMate’s initial 14-county Kansas City metro launch area.`}</p>}
            {!pickupCounty && <p style={{ margin: "8px 0 0", color: "#69756d", fontSize: 12 }}>WashMate’s planned launch area covers 14 Kansas City metro counties in Missouri and Kansas. Select a suggested address to check its county; manually entered addresses may need a coverage check.</p>}
            <MapLinks address={pickupAddress} label="MAP PREVIEW" helper="Check that the pickup address is complete and opens at the correct location. Your washer will use the confirmed pickup address for navigation once order dispatch is connected." />
            {pickupAddress.trim().length >= 8 && <MapPinPicker address={pickupAddress} initialPosition={pickupCoordinates} onPinChange={(position, formattedAddress) => { setPickupCoordinates(position); if (formattedAddress) setPinAddressLabel(formattedAddress); }} />}
            {pinAddressLabel && <p style={{ marginTop: 8, color: "#53675a", fontSize: 12 }}>Nearest mapped address: {pinAddressLabel}</p>}
          </section>

          {step === 2 && <section className="form-section">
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
            <label className="form-field"><span>ANYTHING ELSE WE SHOULD KNOW?</span><textarea name="laundryNotes" rows={3} placeholder="For example: two comforters, king-size bedding, stain treatment, fragrance preferences…" /></label>
            <div style={{ marginTop: 20, padding: 20, borderRadius: 14, border: "1px solid #cbdccf", background: "#f2f7f1" }}><span className="mini-label">YOUR ESTIMATED QUOTE</span><div style={{ display: "grid", gap: 9, marginTop: 12 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Estimated laundry</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Pickup & delivery distance fee</span><strong>From ${estimatedDistanceFee.toFixed(2)}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #d7e3d8", paddingTop: 12, fontSize: 18 }}><strong>Estimated total</strong><strong>{estimatedTotal === null ? "Custom quote" : `${estimatedTotal.toFixed(2)}+`}</strong></div></div><p style={{ margin: "12px 0 0", color: "#64756a", fontSize: 12, lineHeight: 1.55 }}>The distance fee starts at $7.99 and may change after we verify the pickup and delivery route. We’ll show you any adjustment and ask for your approval before collecting payment. Laundry weight is also confirmed before the final charge.</p></div>
          </section>}

          <div className="form-submit-row"><p><span>🔒</span> {step === 1 ? "Your details are used to prepare your estimate. No order or payment is created." : "You’ll review the amount and pay securely through Stripe. Your order is confirmed only after payment verification."}</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>{step === 2 && <button className="button button-light" type="button" onClick={() => setStep(1)}>← Back</button>}<button className="button button-dark form-submit" type="submit" disabled={checkoutLoading}>{checkoutLoading ? "Opening secure checkout…" : step === 1 ? "Continue to price estimate" : "Continue to secure checkout"} <span>→</span></button></div></div>{checkoutError && <p role="alert" style={{ color: "#9a342b", fontSize: 13, margin: "10px 0" }}>{checkoutError}</p>}
        </form>

        <aside className="booking-summary">
          <span className="mini-label">YOUR REQUEST SO FAR</span>
          <h3>A little more room<br />in your day.</h3>
          <div className="summary-line"><span>Service</span><strong>{selectedService}</strong></div>
          <div className="summary-line"><span>Estimated bags</span><strong>{bagCount} × 13-gallon</strong></div><div className="summary-line"><span>Estimated dry weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div className="summary-line"><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div className="summary-line"><span>Estimated distance fee</span><strong>{step === 2 ? `From ${estimatedDistanceFee.toFixed(2)}` : "Calculated in estimate"}</strong></div><div className="summary-line"><span>Estimated total</span><strong>{step === 2 && estimatedTotal !== null ? `${estimatedTotal.toFixed(2)}+` : "Shown next"}</strong></div><div className="summary-line"><span>Bedding / bulky items</span><strong>{includesBedding || service === "bedding" || service === "bulky" ? "Included" : "Not selected"}</strong></div><div className="summary-line"><span>Comforter capability</span><strong>{includesComforter ? "Required" : "Not required"}</strong></div>
          <div className="summary-foot">Standard wash & fold uses $1.89/lb with a $25 minimum. The quote adds a $7.99 starting distance fee; the final route-based fee may vary and will be shown for approval before payment. Bedding, bulky, and special-care services require a custom laundry quote. This is an estimate until you complete secure checkout and Stripe verifies payment.</div>
          <div className="summary-art">✳</div>
        </aside>
      </section>

      {submitted && <div className="review-overlay" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <div className="review-card"><button className="review-close" type="button" onClick={() => setSubmitted(false)} aria-label="Close review">×</button><span className="mini-label">DETAILS READY TO REVIEW</span><h2 id="review-title">You’re one step closer.</h2><p>Your information passed the required-field checks in this preview.</p><div className="review-summary"><div><span>Selected service</span><strong>{selectedService}</strong></div><div><span>Estimated bag count</span><strong>{bagCount} × 13-gallon</strong></div><div><span>Estimated weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div><span>Starting distance fee</span><strong>${estimatedDistanceFee.toFixed(2)}</strong></div><div><span>Estimated total</span><strong>{estimatedTotal === null ? "Custom quote + distance fee" : `${estimatedTotal.toFixed(2)}+`}</strong></div><div><span>Bedding / bulky items</span><strong>{includesBedding ? "Included" : "Not selected"}</strong></div><div><span>Comforter capability needed</span><strong>{includesComforter ? "Yes" : "No"}</strong></div></div><p className="review-disclaimer">This is an estimate, not a submitted order. Laundry weight is confirmed at pickup. The $7.99 distance fee is charged as the starting estimate. Any later price adjustment requires your approval. Payment is collected by Stripe; the order is confirmed after Stripe verifies payment.</p><p style={{ margin: "14px 0", color: "#53675a", fontSize: 13, lineHeight: 1.55 }}>You can view and adjust this estimate without an account. A WashMate account will be required before you submit an actual order.</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}><Link className="button button-dark" href="/auth?next=%2Fbook">Sign in to continue <span>→</span></Link><button className="button button-light" type="button" onClick={() => setSubmitted(false)}>Back to edit details</button></div></div>
      </div>}
    </main>
  );
}
