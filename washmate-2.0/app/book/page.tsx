"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { trackAnalyticsEvent } from "../../lib/analytics";
import { PolicyConsentSection } from "../components/PolicyConsentSection";
import { usePolicyConsent } from "../components/usePolicyConsent";


const serviceOptions = [
  { value: "wash-fold", label: "Everyday wash & fold" },
  { value: "bedding", label: "Bedding (sheets, blankets, comforters)" },
  { value: "bulky", label: "Bulky items (large or oversized loads)" },
  { value: "mixed", label: "Mixed load" },
  { value: "special", label: "Special care / delicate items" },
];

const US_STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
  ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
  ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
  ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
  ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
  ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
  ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
  ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"],
  ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
  ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
] as const;

type SavedAddress = { id:string; label:string|null; recipient_name:string; phone:string|null; address_line1:string; address_line2:string|null; city:string; state:string; postal_code:string; is_default:boolean };

const BAG_ESTIMATES = [
  { value: "light", label: "Lightly filled", range: "10–12 lb", pounds: 11, detail: "Loose everyday clothes" },
  { value: "typical", label: "Typical full bag", range: "12–15 lb", pounds: 13.5, detail: "A normal mixed clothing load" },
  { value: "heavy", label: "Full / heavier bag", range: "15–16 lb", pounds: 15.5, detail: "More jeans, towels, or dense items" },
];



export default function BookingPage() {
  const policyConsent = usePolicyConsent();
  const [service, setService] = useState("wash-fold");
  const [bagCount, setBagCount] = useState("1");
  const [bagFill, setBagFill] = useState("typical");
  const [includesBedding, setIncludesBedding] = useState(false);
  const [includesComforter, setIncludesComforter] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [submittedOrder, setSubmittedOrder] = useState<{ orderId: string; orderNumber: number; pickupDate: string; pickupWindowStart: string; pickupWindowEnd: string } | null>(null);
  const [checkoutError, setCheckoutError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [step, setStep] = useState(1);
  const [pickupDate, setPickupDate] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 86_400_000)));
  const [fulfillmentDelayAccepted, setFulfillmentDelayAccepted] = useState(false);
  const [pickupWindows, setPickupWindows] = useState<{ start: string; end: string; remaining: number; eligible: boolean; available: boolean }[]>([]);
  const [pickupZip, setPickupZip] = useState("");
  const [selectedPickupWindowStart, setSelectedPickupWindowStart] = useState("");
  const [windowsLoading, setWindowsLoading] = useState(false);
  const [windowsError, setWindowsError] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const reviewCloseRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const restoringDraft = useRef(false);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);

  useEffect(() => {
    if (step === 2) stepHeadingRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (!submitted) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    reviewCloseRef.current?.focus();

    function handleReviewKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setSubmitted(false);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = document.getElementById("review-dialog");
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleReviewKeyDown);
    return () => {
      document.removeEventListener("keydown", handleReviewKeyDown);
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [submitted]);

  useEffect(() => {
    fetch("/api/customer/profile", { cache: "no-store" }).then(async response => {
      if (!response.ok) return null;
      return response.json();
    }).then(data => {
      if (!data || !formRef.current) return;
      setSavedAddresses(data.addresses ?? []);
      if (restoringDraft.current) return;
      const profileName = String(data.profile?.full_name ?? "").trim().split(" ");
      const values: Record<string,string> = {
        firstName: profileName[0] ?? "",
        lastName: profileName.slice(1).join(" "),
        email: data.email ?? "",
        phone: data.profile?.phone ?? "",
      };
      for (const [name,value] of Object.entries(values)) {
        const field = formRef.current.elements.namedItem(name) as HTMLInputElement | null;
        if (field && !field.value) field.value = value;
      }
      const defaultAddress = (data.addresses ?? []).find((item:SavedAddress) => item.is_default) ?? (data.addresses ?? [])[0];
      if (defaultAddress) applySavedAddress(defaultAddress);
    }).catch(() => undefined);
  }, []);

  function applySavedAddress(address: SavedAddress) {
    const form = formRef.current;
    if (!form) return;
    setPickupZip(address.postal_code ?? "");
    const values: Record<string,string> = {
      address: address.address_line1 ?? "", unit: address.address_line2 ?? "",
      city: address.city ?? "", state: address.state ?? "", zip: address.postal_code ?? "",
      firstName: String(address.recipient_name ?? "").trim().split(" ")[0] ?? "",
      phone: address.phone ?? "",
    };
    const recipientParts = String(address.recipient_name ?? "").trim().split(" ");
    values.firstName = recipientParts[0] ?? "";
    values.lastName = recipientParts.slice(1).join(" ");
    for (const [name,value] of Object.entries(values)) {
      const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
      if (field) field.value = value;
    }
  }

  useEffect(() => {
    trackAnalyticsEvent("booking_started", { platform: "web" });
    const draft = sessionStorage.getItem("washmate_booking_draft");
    if (draft) {
      restoringDraft.current = true;
      try {
        const saved = JSON.parse(draft);
        setService(saved.service ?? "wash-fold"); setBagCount(saved.bagCount ?? "1"); setBagFill(saved.bagFill ?? "typical");
        setPickupDate((current) => saved.pickupDate ?? current);
        setFulfillmentDelayAccepted(saved.fulfillmentDelayAccepted === true); setIncludesBedding(saved.includesBedding === true); setIncludesComforter(saved.includesComforter === true);
        setPickupZip(String(saved.fields?.zip ?? ""));
        setTimeout(() => { const form = formRef.current; if (form && saved.fields) for (const [name,value] of Object.entries(saved.fields)) { const field=form.elements.namedItem(name) as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null; if(field) field.value=String(value??""); } }, 0);
      } catch { /* Ignore an invalid temporary booking draft. */ }
      sessionStorage.removeItem("washmate_booking_draft");
    }
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("service");
    if (requested && ["wash-fold", "bedding", "bulky", "mixed", "special"].includes(requested)) setService(requested);
    const zip = params.get("zip");
    if (zip) setPickupZip(zip);
  }, []);


  useEffect(() => {
    let active = true;
    setWindowsLoading(false);
    setPickupWindows([]);
    setSelectedPickupWindowStart("");
    if (!/^\d{5}$/.test(pickupZip)) {
      setWindowsError("Enter a five-digit pickup ZIP code to check washer availability.");
      return () => { active = false; };
    }
    if (service !== "wash-fold" && service !== "mixed") {
      setWindowsError("This laundry service requires a custom quote before availability can be confirmed.");
      return () => { active = false; };
    }

    setWindowsLoading(true);
    setWindowsError("");
    const params = new URLSearchParams({
      date: pickupDate,
      zip: pickupZip,
      serviceType: service,
    });
    fetch(`/api/pickup-windows?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Pickup availability is unavailable.");
        if (active) {
          const nextWindows = data.windows ?? [];
          setPickupWindows(nextWindows);
          setWindowsError(data.message ?? "");
          setSelectedPickupWindowStart((current) => nextWindows.some((slot: { start: string; available: boolean }) => slot.start === current && slot.available) ? current : "");
        }
      })
      .catch((error) => {
        if (active) {
          setPickupWindows([]);
          setWindowsError(error instanceof Error ? error.message : "Pickup availability is unavailable.");
        }
      })
      .finally(() => { if (active) setWindowsLoading(false); });
    return () => { active = false; };
  }, [pickupDate, pickupZip, service]);

  const selectedService = useMemo(() => serviceOptions.find((item) => item.value === service)?.label ?? "Everyday wash & fold", [service]);

  useEffect(() => {
    trackAnalyticsEvent("booking_service_selected", { service_type: service });
  }, [service]);
  const selectedBagEstimate = BAG_ESTIMATES.find((item) => item.value === bagFill) ?? BAG_ESTIMATES[1];
  const estimatedPounds = Math.max(0, Number(bagCount) || 0) * selectedBagEstimate.pounds;
  const bagPrice: number | null = Number(bagCount) >= 1 && Number(bagCount) <= 3 ? ([0, 25, 35, 45][Number(bagCount)] ?? null) : null;
  const estimatedPrice = service === "wash-fold" || service === "mixed" ? bagPrice : null;
  const estimatedDistanceFee = 5.99;
  const estimatedTotal = estimatedPrice === null ? null : estimatedPrice + estimatedDistanceFee;

  async function openStripeCheckout(orderId: string) {
    setCheckoutLoading(true);
    setCheckoutError("");
    try {
      const response = await fetch("/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.checkoutUrl !== "string") {
        throw new Error(result.error || "Your order is reserved, but secure checkout could not be opened. Please retry checkout below; do not submit another order.");
      }
      const checkoutUrl = new URL(result.checkoutUrl, window.location.origin);
      if (checkoutUrl.origin !== window.location.origin || checkoutUrl.pathname !== "/checkout/stripe") {
        throw new Error("WashMate returned an invalid checkout link. Your order is reserved; please contact support rather than submitting another order.");
      }
      window.location.assign(checkoutUrl.toString());
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : "Your order is reserved, but secure checkout could not be opened. Please retry below.");
    } finally {
      setCheckoutLoading(false);
    }
  }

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
    if (!policyConsent.ready) {
      setCheckoutError("Please wait while WashMate verifies your policy acceptance, then try again.");
      return;
    }
    if (policyConsent.enabled && !policyConsent.accepted) {
      setCheckoutError("Please review and agree to the WashMate Terms of Service, Privacy Policy, and Refund & Cancellation Policy before submitting your order.");
      return;
    }
    if (Number(bagCount) > 3) {
      setCheckoutError("Orders of 4 or more bags require a custom quote. Please contact WashMate before submitting this request.");
      return;
    }
    if (service !== "wash-fold" && service !== "mixed") {
      setCheckoutError("Bedding, bulky, and special-care loads need a custom quote before checkout. Please contact WashMate so we can confirm the price.");
      return;
    }
    if (!pickupDate) {
      setCheckoutError("Choose a pickup date before submitting your order request.");
      return;
    }
    if (windowsLoading || windowsError) {
      setCheckoutError("We’re still checking pickup availability. Please wait a moment and try again.");
      return;
    }
    if (!pickupWindows.some((slot) => slot.available)) {
      setCheckoutError("There are no pickup appointments left on that date. Please choose another date.");
      return;
    }
    if (!selectedPickupWindowStart || !pickupWindows.some((slot) => slot.start === selectedPickupWindowStart && slot.available)) {
      setCheckoutError("Please select one of the available two-hour pickup windows.");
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
    trackAnalyticsEvent("order_request_attempted", { platform: "web", service_type: service });
    try {
      const response = await fetch("/api/checkout/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceType: service,
          bagCount: Number(bagCount),
          bagFill,
          pickupDate,
          pickupWindowStart: selectedPickupWindowStart,
          fulfillmentDelayAccepted,
          policyConsentAccepted: policyConsent.accepted,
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
          includesBedding,
          includesComforter,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.orderId) {
        const failureCode = typeof result.code === "string" ? result.code
          : response.status === 401 ? "authentication_required"
          : response.status === 409 ? "pickup_or_reservation_conflict"
          : response.status === 503 ? "pickup_availability_unavailable"
          : response.status === 400 ? "booking_validation_failed"
          : response.status >= 500 ? "order_request_server_error"
          : "order_request_failed";
        trackAnalyticsEvent("order_request_failed", {
          platform: "web",
          service_type: service,
          failure_code: failureCode,
          failure_stage: "order_request_submission",
          http_status: response.status,
        });
        failureTracked = true;
      }
      if (response.status === 401) {
        const bookingDraft = { fields: Object.fromEntries(new FormData(form).entries()), service, bagCount, bagFill, pickupDate, fulfillmentDelayAccepted, includesBedding, includesComforter };
        sessionStorage.setItem("washmate_booking_draft", JSON.stringify(bookingDraft));
        window.location.assign("/auth?mode=signin&next=%2Fbook");
        return;
      }
      if (!response.ok || !result.orderId) throw new Error(result.error || "Your order request could not be submitted.");
      trackAnalyticsEvent("order_request_submitted", { service_type: service, order_number: result.orderNumber, fulfillment: "payment_first_washer_claim" });
      const contactName = [data.get("firstName"), data.get("lastName")].map(value=>String(value??"").trim()).filter(Boolean).join(" ");
      fetch("/api/customer/profile", { method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify({full_name:contactName,phone:data.get("phone")}) }).catch(()=>undefined);
      const duplicateAddress = savedAddresses.some((address:SavedAddress) => String(address.address_line1).toLowerCase()===String(data.get("address")).trim().toLowerCase() && String(address.postal_code)===String(data.get("zip")).trim());
      if (!duplicateAddress) fetch("/api/customer/addresses", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({label:"Home",recipient_name:contactName,phone:data.get("phone"),address_line1:data.get("address"),address_line2:data.get("unit"),city:data.get("city"),state:String(data.get("state")).toUpperCase(),postal_code:data.get("zip"),is_default:savedAddresses.length===0}) }).catch(()=>undefined);
      setSubmittedOrder({ orderId: result.orderId, orderNumber: result.orderNumber, pickupDate: result.pickupDate, pickupWindowStart: result.pickupWindowStart, pickupWindowEnd: result.pickupWindowEnd });
      await openStripeCheckout(result.orderId);
    } catch (error) {
      if (!failureTracked) trackAnalyticsEvent("order_request_failed", { platform: "web", service_type: service, failure_code: "network_or_unexpected_error" });
      setCheckoutError(error instanceof Error ? error.message : "We could not start checkout. Please try again.");
    } finally {
      setCheckoutLoading(false);
    }
  }

  return (
    <main className="booking-page">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <nav className="nav wrap" aria-label="Main navigation">
        <Link className="brand" href="/" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/">← Back to home</Link>
      </nav>

      <section className="booking-page-intro wrap" id="main-content" tabIndex={-1}>
        <span className="eyebrow"><span className="eyebrow-dot" /> YOUR FRESH START BEGINS HERE</span>
        <h1>Let’s make laundry<br /><em>the easy part.</em></h1>
        <p>Tell us a little about your load and where to find you. We’ll use these details to prepare your service request.</p>
        <div className="booking-progress"><span className="progress-active" /><span className={step === 2 ? "progress-active" : ""} /><span /><small>{step === 1 ? "STEP 1 OF 2 · YOUR DETAILS" : "STEP 2 OF 2 · YOUR ESTIMATE"}</small></div>
      </section>

      <section className="booking-form-wrap wrap">
        <form ref={formRef} className="customer-form" style={submittedOrder ? { display: "none" } : undefined} onSubmit={handleSubmit}>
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
            {savedAddresses.length > 0 && <label className="form-field" style={{marginBottom:16}}><span>USE A SAVED PICKUP ADDRESS</span><select defaultValue="" onChange={event=>{const selected=savedAddresses.find((address:SavedAddress)=>address.id===event.target.value);if(selected)applySavedAddress(selected);}}><option value="">Enter a new address</option>{savedAddresses.map((address:SavedAddress)=><option key={address.id} value={address.id}>{address.label||"Saved address"} — {address.address_line1}, {address.city}</option>)}</select></label>}
            <div className="form-grid">
              <label className="form-field full-field"><span>STREET ADDRESS *</span><input name="address" autoComplete="address-line1" placeholder="Street number and street name" maxLength={180} required /></label>
              <label className="form-field"><span>CITY *</span><input name="city" autoComplete="address-level2" placeholder="City" maxLength={100} required /></label>
              <label className="form-field"><span>STATE *</span><select name="state" autoComplete="address-level1" defaultValue="" required><option value="" disabled>Select state</option>{US_STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
              <label className="form-field"><span>ZIP CODE *</span><input name="zip" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} value={pickupZip} onChange={(event) => setPickupZip(event.target.value.replace(/\D/g, "").slice(0, 5))} placeholder="5-digit ZIP" required /></label>
              <label className="form-field"><span>APARTMENT / UNIT</span><input name="unit" autoComplete="address-line2" placeholder="Apt, suite, unit (optional)" /></label>
              <label className="form-field full-field"><span>PICKUP NOTES</span><textarea name="pickupNotes" rows={3} placeholder="Gate code, where to leave the laundry, or other helpful details (optional)" /></label>
            </div>
            <p style={{ margin: "8px 0 0", color: "#69756d", fontSize: 12 }}>Enter the complete address manually. Your selected pickup window is held while you complete secure checkout. Washers only see the order after Stripe confirms payment.</p>
          </section>

          {step === 2 && <section className="form-section">
            <div className="form-section-heading"><span>03</span><div><h2 ref={stepHeadingRef} tabIndex={-1}>Tell us about your laundry</h2><p>Choose the type of service and approximate load size.</p></div></div>
            <div className="form-field" style={{ marginTop: 20, padding: 18, border: "1px solid #dfe8df", borderRadius: 14, background: "#fbfcf8" }}>
              <span>PICKUP DATE *</span>
              <p style={{ margin: "7px 0 12px", color: "#66756c", fontSize: 13 }}>Choose your date, then select one of the five available two-hour pickup windows. Times are shown in Central Time.</p>
              <label className="form-field" style={{ maxWidth: 260 }}>
                <span>PICKUP DATE</span>
                <input type="date" value={pickupDate} min={new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 86_400_000))} max={new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 7 * 86_400_000))} onChange={(event) => setPickupDate(event.target.value)} required />
              </label>
              {windowsLoading ? <p role="status">Checking pickup availability…</p> : windowsError ? <p role="alert" style={{ color: "#8f3028" }}>{windowsError}</p> : <div style={{ marginTop: 14 }}>
                <span className="mini-label">SELECT A TWO-HOUR PICKUP WINDOW · CENTRAL TIME</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 10, marginTop: 10 }}>
                  {pickupWindows.map((slot) => {
                    const startLabel = new Date(`2000-01-01T${slot.start}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
                    const endLabel = new Date(`2000-01-01T${slot.end}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
                    const selected = selectedPickupWindowStart === slot.start;
                    return <label key={slot.start} style={{ display: "flex", alignItems: "flex-start", gap: 9, padding: 13, border: selected ? "2px solid #39765b" : "1px solid #dce5dc", borderRadius: 12, background: selected ? "#f0f7f0" : slot.available ? "#fff" : "#f3f4f2", opacity: slot.available ? 1 : 0.58, cursor: slot.available ? "pointer" : "not-allowed" }}>
                      <input type="radio" name="pickupWindow" value={slot.start} checked={selected} disabled={!slot.available} onChange={() => setSelectedPickupWindowStart(slot.start)} style={{ marginTop: 3 }} />
                      <span><strong style={{ display: "block", color: "#243b30", fontSize: 14 }}>{startLabel}–{endLabel}</strong><small style={{ display: "block", marginTop: 5, color: slot.available ? "#39765b" : "#8b554e" }}>{slot.available ? `${slot.remaining} spot${slot.remaining === 1 ? "" : "s"} available` : slot.eligible ? "Fully booked" : "No washer available"}</small></span>
                    </label>;
                  })}
                </div>
                {!pickupWindows.some((slot) => slot.available) && <p role="status" style={{ color: "#8f3028", marginTop: 12 }}>No pickup appointments are available on this date. Please choose another date.</p>}
                {selectedPickupWindowStart && <p role="status" style={{ marginTop: 12, color: "#315a42", lineHeight: 1.6 }}>Selected pickup window: <strong>{(() => { const slot = pickupWindows.find((item) => item.start === selectedPickupWindowStart); if (!slot) return ""; const start = new Date(`2000-01-01T${slot.start}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }); const end = new Date(`2000-01-01T${slot.end}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }); return `${start}–${end} Central Time`; })()}</strong>. This exact window will be reserved for checkout.</p>}
              </div>}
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
            <fieldset className="form-field form-fieldset">
              <legend>WHAT KIND OF LAUNDRY DO YOU HAVE? *</legend>
              <div className="service-choice-grid">
                {serviceOptions.map((option) => <label className={service === option.value ? "choice-card choice-selected" : "choice-card"} key={option.value}>
                  <input type="radio" name="service" value={option.value} checked={service === option.value} onChange={() => { setService(option.value); if (option.value === "bedding" || option.value === "bulky") setIncludesBedding(true); }} />
                  <span className="choice-radio" />
                  <span className="choice-label">{option.label}</span>
                </label>)}
              </div>
            </fieldset>
            <fieldset className="form-field form-fieldset" style={{ marginTop: 22, padding: 18, border: "1px solid #dfe8df", borderRadius: 14, background: "#fbfcf8" }}>
              <legend>PICTURE GUIDE · HOW MANY 13-GALLON BAGS?</legend>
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
              <label className="form-field" style={{ marginTop: 16, maxWidth: 220 }}><span>NUMBER OF BAGS</span><input type="number" min="1" max="3" step="1" value={bagCount} onChange={(event) => setBagCount(event.target.value)} required /></label>
              <div style={{ marginTop: 14, padding: 14, borderRadius: 10, background: "#eaf2eb", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: "#3f5948", fontSize: 13 }}>Estimated dry laundry weight</span><strong style={{ color: "#244c35", fontSize: 18 }}>{estimatedPounds.toFixed(1)} lb</strong>
              </div>
              <small style={{ display: "block", marginTop: 9, color: "#748178", lineHeight: 1.5 }}>Research-based rule of thumb: a full 13-gallon bag commonly falls around 10–15 lb; fuller/heavier examples may reach about 15–16 lb. Actual weight varies by fabric and packing. We confirm the scale weight before final pricing.</small>
            </fieldset>
            <div className="load-requirements">
              <span className="mini-label">BULKY ITEM CHECK</span>
              <p>Help us match your order with a washer that has enough room.</p>
              <label className="equipment-check"><input type="checkbox" checked={includesBedding} onChange={(event) => setIncludesBedding(event.target.checked)} /><span><strong>This load includes bedding or large blankets</strong><small>Sheets, quilts, blankets, or bulky bedding.</small></span></label>
              <label className="equipment-check"><input type="checkbox" checked={includesComforter} onChange={(event) => setIncludesComforter(event.target.checked)} /><span><strong>This load includes one or more comforters</strong><small>We’ll require a washer that has specifically listed comforter capability.</small></span></label>
            </div>
            <label className="form-field"><span>ANYTHING ELSE WE SHOULD KNOW?</span><textarea name="laundryNotes" rows={3} placeholder="For example: two comforters, king-size bedding, stain treatment, fragrance preferences…" /></label>
            <div style={{ marginTop: 20, padding: 20, borderRadius: 14, border: "1px solid #cbdccf", background: "#f2f7f1" }}><span className="mini-label">YOUR ESTIMATED QUOTE</span><div style={{ display: "grid", gap: 9, marginTop: 12 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Estimated laundry</span><strong>{estimatedPrice === null ? "Custom quote" : `$${estimatedPrice.toFixed(2)}`}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>Pickup & delivery fee</span><strong>${estimatedDistanceFee.toFixed(2)}</strong></div><div style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #d7e3d8", paddingTop: 12, fontSize: 18 }}><strong>Estimated total</strong><strong>{estimatedTotal === null ? "Custom quote" : `$${estimatedTotal.toFixed(2)}+`}</strong></div></div><p style={{ margin: "12px 0 0", color: "#64756a", fontSize: 12, lineHeight: 1.55 }}>Laundry pricing is $25 for 1 bag, $35 for 2 bags, and $45 for 3 bags, plus the $5.99 pickup and delivery fee. Four or more bags require a custom quote. Your washer receives 80% of the laundry price, plus the full $5.99 pickup and delivery fee. WashMate retains 20% of the laundry price before processing fees. Applicable tax is shown before payment.</p></div>
          </section>}

          {step === 2 && <PolicyConsentSection enabled={policyConsent.enabled} ready={policyConsent.ready} accepted={policyConsent.accepted} alreadyAccepted={policyConsent.alreadyAccepted} onChange={policyConsent.setChecked} />}
          <div className="form-submit-row"><p><span>🔒</span> {step === 1 ? "Your details are used to prepare your estimate. No order or payment is created." : "Your selected pickup window is reserved for 30 minutes while you complete secure Stripe sandbox checkout. An order is not offered to washers until payment is verified."}</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>{step === 2 && <button className="button button-light" type="button" onClick={() => setStep(1)}>← Back</button>}<button className="button button-dark form-submit" type="submit" disabled={checkoutLoading || (step === 2 && (!policyConsent.ready || (policyConsent.enabled && !policyConsent.accepted)))}>{checkoutLoading ? "Submitting request…" : step === 1 ? "Continue to price estimate" : "Submit order request"} <span>→</span></button></div></div>{checkoutError && <div role="alert" style={{ color: "#8f3028", fontSize: 13, margin: "10px 0", padding: 14, border: "1px solid #e8c7c2", borderRadius: 10, background: "#fff8f6" }}><strong>Your order request wasn’t submitted.</strong><p style={{ margin: "6px 0" }}>{checkoutError}</p><p style={{ margin: "6px 0" }}>Your booking details are still on this page. You can correct the issue and try submitting your order request again. If it keeps happening, <Link href="/help" style={{ textDecoration: "underline", fontWeight: 700 }}>contact WashMate support</Link> and include the approximate time of your attempt. No payment is collected at this stage. A secure Stripe checkout link is provided after your pickup reservation. Your order is offered to eligible washers only after Stripe confirms payment.</p></div>}
            {needsSignIn && <Link href="/auth?mode=signin&next=%2Fbook" target="_blank" rel="noreferrer" style={{ display: "inline-block", margin: "0 0 12px", color: "#2878C8", fontWeight: 700 }}>Open sign-in in a new tab</Link>}
        </form>

        {submittedOrder && <section className="dispatch-panel" role="status" style={{ marginTop: 20 }}><span className="mini-label">REQUEST RECEIVED</span><h2>Your order request is in the queue.</h2><p>WashMate order #{submittedOrder.orderNumber} has been saved. Your pickup appointment is reserved for <strong>{new Date(`${submittedOrder.pickupDate}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" })}</strong>, <strong>{new Date(`2000-01-01T${submittedOrder.pickupWindowStart}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" })}–{new Date(`2000-01-01T${submittedOrder.pickupWindowEnd}Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" })} Central Time</strong>. Your selected pickup window is reserved. Complete secure Stripe checkout to confirm your order; only paid orders are offered to eligible washers.</p><p><strong>Your order is reserved, but you have not been charged yet.</strong> Complete secure Stripe sandbox checkout to confirm it. Your order is not offered to washers until payment succeeds.</p>{checkoutError && <p role="alert" style={{ color: "#8f3028", lineHeight: 1.5 }}>{checkoutError}</p>}<div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}><button className="button button-dark" type="button" disabled={checkoutLoading} onClick={() => openStripeCheckout(submittedOrder.orderId)}>{checkoutLoading ? "Opening secure checkout…" : "Continue to secure checkout →"}</button><Link className="button button-light" href="/account">View your account</Link></div></section>}

        <aside className="booking-summary">
          <span className="mini-label">YOUR REQUEST SO FAR</span>
          <h3>A little more room<br />in your day.</h3>
          <div className="summary-line"><span>Service</span><strong>{selectedService}</strong></div>
          <div className="summary-line"><span>Estimated bags</span><strong>{bagCount} × 13-gallon</strong></div><div className="summary-line"><span>Estimated dry weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div className="summary-line"><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `$${estimatedPrice.toFixed(2)}`}</strong></div><div className="summary-line"><span>Pickup & delivery fee</span><strong>{step === 2 ? `$${estimatedDistanceFee.toFixed(2)}` : "Calculated in estimate"}</strong></div><div className="summary-line"><span>Estimated total</span><strong>{step === 2 && estimatedTotal !== null ? `$${estimatedTotal.toFixed(2)}+` : "Shown next"}</strong></div><div className="summary-line"><span>Bedding / bulky items</span><strong>{includesBedding || service === "bedding" || service === "bulky" ? "Included" : "Not selected"}</strong></div><div className="summary-line"><span>Comforter capability</span><strong>{includesComforter ? "Required" : "Not required"}</strong></div>
          <div className="summary-foot">Standard wash & fold is priced by bag count: $25 for 1 bag, $35 for 2 bags, or $45 for 3 bags, plus the $5.99 pickup and delivery fee. Four or more bags require a custom quote. Your washer receives 80% of the laundry price, plus the full $5.99 pickup and delivery fee. WashMate retains 20% of the laundry price before processing fees. Applicable tax is shown before payment. Bedding, bulky, and special-care services require a custom laundry quote.</div>
          <div className="summary-art">✳</div>
        </aside>
      </section>

      {submitted && <div className="review-overlay" id="review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title" aria-describedby="review-description">
        <div className="review-card"><button ref={reviewCloseRef} className="review-close" type="button" onClick={() => setSubmitted(false)} aria-label="Close review">×</button><span className="mini-label">DETAILS READY TO REVIEW</span><h2 id="review-title">You’re one step closer.</h2><p id="review-description">Your information passed the required-field checks in this preview.</p><div className="review-summary"><div><span>Selected service</span><strong>{selectedService}</strong></div><div><span>Estimated bag count</span><strong>{bagCount} × 13-gallon</strong></div><div><span>Estimated weight</span><strong>{estimatedPounds.toFixed(1)} lb</strong></div><div><span>Estimated laundry price</span><strong>{estimatedPrice === null ? "Custom quote" : `$${estimatedPrice.toFixed(2)}`}</strong></div><div><span>Pickup & delivery fee</span><strong>${estimatedDistanceFee.toFixed(2)}</strong></div><div><span>Estimated total</span><strong>{estimatedTotal === null ? "Custom quote + pickup/delivery fee" : `$${estimatedTotal.toFixed(2)}+`}</strong></div><div><span>Bedding / bulky items</span><strong>{includesBedding ? "Included" : "Not selected"}</strong></div><div><span>Comforter capability needed</span><strong>{includesComforter ? "Yes" : "No"}</strong></div></div><p className="review-disclaimer">This is an estimate, not a submitted order. Laundry weight is confirmed at pickup. The $5.99 pickup and delivery fee is included in the checkout estimate. WashMate’s commission is not an added customer fee. Any later price adjustment requires your approval. Payment is collected by Stripe; the order is confirmed after Stripe verifies payment.</p><p style={{ margin: "14px 0", color: "#53675a", fontSize: 13, lineHeight: 1.55 }}>You can view and adjust this estimate without an account. A WashMate account will be required before you submit an actual order.</p><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}><Link className="button button-dark" href="/auth?next=%2Fbook">Sign in to continue <span>→</span></Link><button className="button button-light" type="button" onClick={() => setSubmitted(false)}>Back to edit details</button></div></div>
      </div>}
    </main>
  );
}