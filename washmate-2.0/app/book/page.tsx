"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { getAnalyticsSessionId, trackAnalyticsEvent } from "../../lib/analytics";
import { createClient } from "../../lib/supabase/client";

const serviceOptions = [
  { value: "wash-fold", label: "Everyday wash & fold" },
  { value: "bedding", label: "Bedding (sheets, blankets, comforters)" },
  { value: "bulky", label: "Bulky items (large or oversized loads)" },
  { value: "mixed", label: "Mixed load" },
  { value: "special", label: "Special care / delicate items" },
];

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
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [step, setStep] = useState(1);
  const [authorized, setAuthorized] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);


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
    let active = true;
    async function loadSavedCustomerDetails() {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !active) return;
        const [{ data: profile }, { data: address }] = await Promise.all([
          supabase.from("profiles").select("full_name,phone").eq("id", user.id).maybeSingle(),
          supabase.from("customer_addresses").select("recipient_name,phone,address_line1,address_line2,city,state,postal_code,delivery_instructions").eq("customer_id", user.id).eq("is_default", true).maybeSingle(),
        ]);
        if (!active || !formRef.current) return;
        const setField = (name: string, value: string | null | undefined) => {
          const field = formRef.current?.elements.namedItem(name);
          if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.value = value ?? "";
        };
        const nameParts = String(profile?.full_name ?? address?.recipient_name ?? "").trim().split(/\\s+/);
        setField("firstName", nameParts.shift() ?? "");
        setField("lastName", nameParts.join(" "));
        setField("email", user.email ?? "");
        setField("phone", profile?.phone ?? address?.phone ?? user.phone ?? "");
        setField("address", address?.address_line1);
        setField("unit", address?.address_line2);
        setField("city", address?.city);
        setField("state", address?.state);
        setField("zip", address?.postal_code);
        setField("pickupNotes", address?.delivery_instructions);
      } catch { /* Saved details are optional; customers can still enter them manually. */ }
    }
    void loadSavedCustomerDetails();
    return () => { active = false; };
  }, []);
  const selectedService = useMemo(() => serviceOptions.find((item) => item.value === service)?.label ?? "Everyday wash & fold", [service]);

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
      setCheckoutError("");
      try {
        const form = event.currentTarget;
        const data = new FormData(form);
        const supabase = createClient();
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        if (!user) { setNeedsSignIn(true); setCheckoutError("Please sign in or create a customer account before continuing. Your entries will remain on this page."); return; }
        const fullName = (String(data.get("firstName") ?? "").trim() + " " + String(data.get("lastName") ?? "").trim()).trim();
        const phone = String(data.get("phone") ?? "").trim();
        const { data: existingProfile, error: profileReadError } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
        if (profileReadError) throw profileReadError;
        const profileWrite = existingProfile ? await supabase.from("profiles").update({ full_name: fullName, phone }).eq("id", user.id) : await supabase.from("profiles").insert({ id: user.id, role: "customer", full_name: fullName, phone });
        if (profileWrite.error) throw profileWrite.error;
        const { data: savedAddress, error: addressReadError } = await supabase.from("customer_addresses").select("id").eq("customer_id", user.id).eq("is_default", true).maybeSingle();
        if (addressReadError) throw addressReadError;
        const addressDetails = { customer_id: user.id, label: "Home", recipient_name: fullName, phone, address_line1: String(data.get("address") ?? "").trim(), address_line2: String(data.get("unit") ?? "").trim() || null, city: String(data.get("city") ?? "").trim(), state: String(data.get("state") ?? "").trim(), postal_code: String(data.get("zip") ?? "").trim(), delivery_instructions: String(data.get("pickupNotes") ?? "").trim() || null, is_default: true, updated_at: new Date().toISOString() };
        const addressWrite = savedAddress ? await supabase.from("customer_addresses").update(addressDetails).eq("id", savedAddress.id).eq("customer_id", user.id) : await supabase.from("customer_addresses").insert(addressDetails);
        if (addressWrite.error) throw addressWrite.error;
        trackAnalyticsEvent("booking_details_completed", { platform: "web" });
        setStep(2);
      } catch (error) { setCheckoutError(error instanceof Error ? error.message : "We could not save your customer details. Please check your information and try again."); }
      return;
    }
    if (step === 2) {
      setCheckoutError("");
      setAuthorized(false);
      setStep(3);
      return;
    }
    setCheckoutError("");
    if (!authorized) {
      setCheckoutError("Please review the estimate and accept the launch-period fulfillment terms before continuing.");
      return;
    }
    setNeedsSignIn(false);
    if (service !== "wash-fold" && service !== "mixed") {
      setCheckoutError("Bedding, bulky, and special-care loads need a custom quote before checkout. Please contact WashMate so we can confirm the price.");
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
      // Read the current browser session immediately before checkout. Sending the
      // access token explicitly avoids relying on a recently refreshed cookie alone.
      const supabase = createClient();
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) {
        setNeedsSignIn(true);
        setCheckoutError("Please sign in to your WashMate account, then return here and try checkout again.");
        return;
      }

      const analyticsSessionId = getAnalyticsSessionId();
      const response = await fetch("/api/checkout/create", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
          ...(analyticsSessionId ? { "X-PostHog-Session-ID": analyticsSessionId } : {}),
        },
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
            stateCode: String(data.get("state") ?? "").trim().toUpperCase() === "MISSOURI" ? "MO" : String(data.get("state") ?? "").trim().toUpperCase() === "KANSAS" ? "KS" : String(data.get("state") ?? "").trim().toUpperCase(),
            zip: data.get("zip"),
          },
          pickupNotes: data.get("pickupNotes"),
          laundryNotes: data.get("laundryNotes"),
          fulfillmentTermsAccepted: authorized,
          includesBedding,
          includesComforter,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.url) {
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
      if (!response.ok || !result.url) throw new Error(result.error || "Secure checkout could not be started.");
      window.location.assign(result.url);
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
        <div className="booking-progress"><span className="progress-active" /><span className={step >= 2 ? "progress-active" : ""} /><span className={step >= 3 ? "progress-active" : ""} /><small>{step === 1 ? "STEP 1 OF 3 · CONTACT & ADDRESS" : step === 2 ? "STEP 2 OF 3 · LAUNDRY & ESTIMATE" : "STEP 3 OF 3 · REVIEW & AUTHORIZE"}</small></div>
      </section>

      <section className="booking-form-wrap wrap">
        <form ref={formRef} className="customer-form" onSubmit={handleSubmit}>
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
              <label className="form-field"><span>STATE *</span><input name="state" autoComplete="address-level1" placeholder="State (e.g. MO or California)" required /></label>
              <label className="form-field"><span>ZIP CODE *</span><input id="zip" name="zip" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} placeholder="5-digit ZIP code" required /></label>
              <label className="form-field full-field"><span>PICKUP NOTES</span><textarea name="pickupNotes" rows={3} placeholder="Gate code, where to leave the laundry, or other helpful details (optional)" /></label>
            </div>
            <p style={{ margin: "8px 0 0", color: "#69756d", fontSize: 12 }}>Enter your complete pickup address. WashMate accepts U.S. addresses. Paid bookings are available only in active service areas with local washer coverage.</p>
          </section>

          {step === 2 && <section className="form-section">
            <div className="form-section-heading"><span>04</span><div><h2>Tell us about your laundry</h2><p>Choose the type of service and approximate load size.</p></div></div>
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
            <div style={{ marginTop: 20, padding: 20, borderRadius: 14, border: "1px solid #cbdccf", background: "#f2f7f1" }}><span className="mini-label">YOUR ESTIMATED QUOTE</span><div style={{ display: "grid", gap: 9, marginTop: 12 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Estimated laundry</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Pickup & delivery distance fee</span><strong>From ${estimatedDistanceFee.toFixed(2)}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #d7e3d8", paddingTop: 12, fontSize: 18 }}><strong>Estimated total</strong><strong>{estimatedTotal === null ? "Custom quote" : `${estimatedTotal.toFixed(2)}+`}</strong></div></div><p style={{ margin: "12px 0 0", color: "#64756a", fontSize: 12, lineHeight: 1.55 }}>The pickup and delivery fee is currently $7.99. Square shows the estimated checkout total and any applicable tax before you pay. Post-pickup weight adjustments are not automated in this version; WashMate will contact you before requesting any additional amount.</p></div>
          </section>}

          {step === 3 && <section className="form-section">
            <div className="form-section-heading"><span>05</span><div><h2>Review your order</h2><p>Confirm the estimate and understand pickup scheduling before authorizing payment.</p></div></div>
            <div style={{ padding: 20, border: "1px solid #cbdccf", borderRadius: 14, background: "#f7faf6" }}>
              <div className="summary-line"><span>Service</span><strong>{selectedService}</strong></div>
              <div className="summary-line"><span>Estimated bags</span><strong>{bagCount} × 13-gallon</strong></div>
              <div className="summary-line"><span>Estimated dry weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div>
              <div className="summary-line"><span>Estimated laundry charge</span><strong>{estimatedPrice === null ? "Custom quote required" : "$" + estimatedPrice.toFixed(2)}</strong></div>
              <div className="summary-line"><span>Pickup & delivery fee</span><strong>$7.99</strong></div>
              <div className="summary-line" style={{ borderTop: "1px solid #d7e3d8", paddingTop: 12, fontSize: 18 }}><strong>Estimated total</strong><strong>{estimatedTotal === null ? "Custom quote" : "$" + estimatedTotal.toFixed(2) + "+ tax if applicable"}</strong></div>
              <p style={{ margin: "12px 0 0", color: "#64756a", fontSize: 12, lineHeight: 1.55 }}>This is an estimate based on the load details provided. Any additional amount due to a verified weight or service adjustment will be presented for your approval before it is charged.</p>
            </div>
            <div style={{ marginTop: 18, padding: 20, borderRadius: 14, border: "1px solid #d9e3d9", background: "#fff" }}>
              <h3 style={{ margin: "0 0 8px" }}>Pickup scheduling and launch-period timing</h3>
              <p style={{ margin: 0, color: "#53675a", fontSize: 14, lineHeight: 1.7 }}>After payment is verified, schedule your pickup for a date within the next 7 days. You’ll choose an available preferred pickup window and a different backup window for that date. All pickup times are shown in Central Time. This 7-day period is a pickup-scheduling window, not a 7-day payment delay or automatic order cancellation.</p>
              <div style={{ marginTop: 14, padding: 16, borderRadius: 12, border: "1px solid #d8c69b", background: "#fffaf0" }}>
                <span className="mini-label">NEW SERVICE NOTICE</span>
                <p style={{ margin: "8px 0 0", color: "#594a2d", fontSize: 13, lineHeight: 1.65 }}>WashMate is a new service and is still recruiting and training local washers. If washer availability is limited, your first order may take longer than usual. WashMate will complete each paid order within a maximum of 14 calendar days after payment confirmation. We’ll contact you if a fulfillment issue arises.</p>
              </div>
            </div>
            <label className="equipment-check" style={{ marginTop: 18, alignItems: "flex-start" }}>
              <input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
              <span><strong>I understand and agree to continue.</strong><small>I authorize secure payment of the displayed estimated total and any applicable tax. I understand WashMate is a new service, first orders may take longer if washer availability is limited, pickup must be scheduled within 7 days after payment verification, and each paid order will be completed within a maximum of 14 calendar days after payment confirmation. Any later price adjustment requires my separate approval.</small></span>
            </label>
          </section>}

          <div className="form-submit-row"><p><span>🔒</span> {step === 1 ? "Your details are used to prepare your estimate. No order or payment is created." : step === 2 ? "Review your estimated load and pricing next. No payment is created yet." : "Your authorization starts secure Square checkout. Pickup scheduling follows payment verification."}</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>{step === 2 && <button className="button button-light" type="button" onClick={() => setStep(1)}>← Back</button>}{step === 3 && <button className="button button-light" type="button" onClick={() => { setAuthorized(false); setStep(2); }}>← Back to estimate</button>}<button className="button button-dark form-submit" type="submit" disabled={checkoutLoading || (step === 3 && !authorized)}>{checkoutLoading ? "Opening secure checkout…" : step === 1 ? "Continue to price estimate" : step === 2 ? "Review order & scheduling" : "Authorize & continue to payment"} <span>→</span></button></div></div>{checkoutError && <div role="alert" style={{ color: "#8f3028", fontSize: 13, margin: "10px 0", padding: 14, border: "1px solid #e8c7c2", borderRadius: 10, background: "#fff8f6" }}><strong>Checkout didn’t open.</strong><p style={{ margin: "6px 0" }}>{checkoutError}</p><p style={{ margin: "6px 0" }}>Your booking details are still on this page. You can correct the issue and try secure checkout again. If it keeps happening, <Link href="/help" style={{ textDecoration: "underline", fontWeight: 700 }}>contact WashMate support</Link> and include the approximate time of your attempt. You have not been charged unless Square displayed and completed a payment.</p></div>}
            {needsSignIn && <Link href="/auth?mode=signin&next=%2Fbook" target="_blank" rel="noreferrer" style={{ display: "inline-block", margin: "0 0 12px", color: "#2878C8", fontWeight: 700 }}>Open sign-in in a new tab</Link>}
        </form>

        <aside className="booking-summary">
          <span className="mini-label">YOUR REQUEST SO FAR</span>
          <h3>A little more room<br />in your day.</h3>
          <div className="summary-line"><span>Service</span><strong>{selectedService}</strong></div>
          <div className="summary-line"><span>Estimated bags</span><strong>{bagCount} × 13-gallon</strong></div><div className="summary-line"><span>Estimated dry weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div className="summary-line"><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div className="summary-line"><span>Estimated distance fee</span><strong>{step === 2 ? `From ${estimatedDistanceFee.toFixed(2)}` : "Calculated in estimate"}</strong></div><div className="summary-line"><span>Estimated total</span><strong>{step === 2 && estimatedTotal !== null ? `${estimatedTotal.toFixed(2)}+` : "Shown next"}</strong></div><div className="summary-line"><span>Bedding / bulky items</span><strong>{includesBedding || service === "bedding" || service === "bulky" ? "Included" : "Not selected"}</strong></div><div className="summary-line"><span>Comforter capability</span><strong>{includesComforter ? "Required" : "Not required"}</strong></div>
          <div className="summary-foot">Standard wash & fold uses $1.89/lb with a $25 minimum plus the current $7.99 pickup and delivery fee. Square displays the estimated checkout total and any applicable tax before payment. Post-pickup weight adjustments are not automated in this version; WashMate will contact you before requesting any additional amount. Bedding, bulky, and special-care services require a custom laundry quote.</div>
          <div className="summary-art">✳</div>
        </aside>
      </section>

      {submitted && <div className="review-overlay" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <div className="review-card"><button className="review-close" type="button" onClick={() => setSubmitted(false)} aria-label="Close review">×</button><span className="mini-label">DETAILS READY TO REVIEW</span><h2 id="review-title">You’re one step closer.</h2><p>Your information passed the required-field checks in this preview.</p><div className="review-summary"><div><span>Selected service</span><strong>{selectedService}</strong></div><div><span>Estimated bag count</span><strong>{bagCount} × 13-gallon</strong></div><div><span>Estimated weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `${estimatedPrice.toFixed(2)}`}</strong></div><div><span>Starting distance fee</span><strong>${estimatedDistanceFee.toFixed(2)}</strong></div><div><span>Estimated total</span><strong>{estimatedTotal === null ? "Custom quote + distance fee" : `${estimatedTotal.toFixed(2)}+`}</strong></div><div><span>Bedding / bulky items</span><strong>{includesBedding ? "Included" : "Not selected"}</strong></div><div><span>Comforter capability needed</span><strong>{includesComforter ? "Yes" : "No"}</strong></div></div><p className="review-disclaimer">This is an estimate, not a submitted order. Laundry weight is confirmed at pickup. The $7.99 distance fee is charged as the starting estimate. Any later price adjustment requires your approval. Payment is collected by Square; the order is confirmed after Square verifies payment.</p><p style={{ margin: "14px 0", color: "#53675a", fontSize: 13, lineHeight: 1.55 }}>You can view and adjust this estimate without an account. A WashMate account will be required before you submit an actual order.</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}><Link className="button button-dark" href="/auth?next=%2Fbook">Sign in to continue <span>→</span></Link><button className="button button-light" type="button" onClick={() => setSubmitted(false)}>Back to edit details</button></div></div>
      </div>}
    </main>
  );
}