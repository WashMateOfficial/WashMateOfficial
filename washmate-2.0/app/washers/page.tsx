"use client";


import Link from "next/link";
import { FormEvent, useState } from "react";
import MapLinks from "../components/MapLinks";
import { PolicyConsentSection } from "../components/PolicyConsentSection";
import { usePolicyConsent } from "../components/usePolicyConsent";

const requirements = [
  { name: "washerDryer", title: "Washer and dryer access", detail: "Do you have reliable access to a washer and dryer you can use for customer orders?" },
  { name: "vehicle", title: "Reliable transportation", detail: "Do you have a vehicle suitable for picking up and returning laundry?" },
  { name: "mobileDevice", title: "Mobile device", detail: "Do you have a smartphone or other mobile device with internet access?" },
  { name: "soap", title: "Laundry soap and supplies", detail: "Can you provide laundry detergent/soap and basic laundry supplies?" },
];

const availabilityOptions = [
  "Weekday mornings", "Weekday afternoons", "Weekday evenings",
  "Weekends", "Flexible / varies",
];

export default function WasherApplicationPage() {
  const policyConsent = usePolicyConsent();
  const [submitted, setSubmitted] = useState(false);
  const [pickupDestination, setPickupDestination] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const [applicationId, setApplicationId] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmissionError("");
    if (!policyConsent.ready) {
      setSubmissionError("Please wait while WashMate verifies your policy acceptance, then try again.");
      return;
    }
    if (policyConsent.enabled && !policyConsent.accepted) {
      setSubmissionError("Please review and agree to the WashMate Terms of Service, Privacy Policy, and Refund & Cancellation Policy before submitting your application.");
      return;
    }
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    const payload = {
      firstName: form.get("firstName"), lastName: form.get("lastName"), email: form.get("email"),
      phone: form.get("phone"), city: form.get("city"), state: form.get("state"), zip: form.get("zip"),
      availability: form.get("availability"), experience: form.get("experience"),
      backgroundCheckAgreement: form.get("backgroundCheckAgreement") === "on",
      policyConsentAccepted: policyConsent.accepted,
      equipment: {
        washerDryer: form.get("washerDryer"), vehicle: form.get("vehicle"),
        mobileDevice: form.get("mobileDevice"), soap: form.get("soap"),
      },
    };
    try {
      const response = await fetch("/api/providers/apply", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401 && result.signInRequired) {
        window.location.assign("/auth?next=%2Fwashers");
        return;
      }
      if (!response.ok || !result.ok) throw new Error(result.error || "We could not submit your application.");
      setApplicationId(result.applicationId || "");
      setSubmitted(true);
    } catch (error) {
      setSubmissionError(error instanceof Error ? error.message : "We could not submit your application. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="washer-page">
      <nav className="nav wrap">
        <Link className="brand" href="/" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/">← Back to home</Link>
      </nav>

      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> JOIN THE WASHMATE NETWORK</span>
        <h1>Make laundry work<br /><em>work for you.</em></h1>
        <p>Tell us about yourself, your service area, and the equipment you can bring to the job. We’re looking for dependable local laundry partners.</p>
        <div className="booking-progress"><span className="progress-active" /><span /><span /><small>WASHER PROVIDER INTEREST</small></div>
      </section>

      <section className="washer-navigation-preview wrap">
        <div className="washer-navigation-copy"><span className="mini-label">WASHER NAVIGATION</span><h2>Find your pickup location.</h2><p>When you receive an assigned order, use its confirmed pickup address to start turn-by-turn directions in Google Maps or Apple Maps.</p></div>
        <MapLinks address={pickupDestination} onAddressChange={setPickupDestination} label="TRY A PICKUP ADDRESS" helper="Navigation preview only. Live assigned-order addresses will populate here after order dispatch is connected." />
      </section>

      <section className="booking-form-wrap washer-form-wrap wrap">
        <form className="customer-form" onSubmit={handleSubmit}>
          <section className="form-section">
            <div className="form-section-heading"><span>01</span><div><h2>Your information</h2><p>How can our provider team reach you?</p></div></div>
            <div className="form-grid">
              <label className="form-field"><span>FIRST NAME *</span><input name="firstName" autoComplete="given-name" placeholder="First name" required /></label>
              <label className="form-field"><span>LAST NAME *</span><input name="lastName" autoComplete="family-name" placeholder="Last name" required /></label>
              <label className="form-field"><span>EMAIL ADDRESS *</span><input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
              <label className="form-field"><span>PHONE NUMBER *</span><input name="phone" type="tel" autoComplete="tel" placeholder="(555) 555-0123" required /></label>
            </div>
          </section>

          <section className="form-section">
            <div className="form-section-heading"><span>02</span><div><h2>Your service area</h2><p>Where would you be available to serve WashMate customers?</p></div></div>
            <div className="form-grid">
              <label className="form-field"><span>CITY *</span><input name="city" autoComplete="address-level2" placeholder="City" required /></label>
              <label className="form-field"><span>STATE *</span><input name="state" autoComplete="address-level1" placeholder="State" required /></label>
              <label className="form-field"><span>ZIP CODE *</span><input name="zip" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} placeholder="5-digit ZIP code" required /></label>
              <label className="form-field"><span>AVAILABILITY *</span><select name="availability" defaultValue="" required><option value="" disabled>Select availability</option>{availabilityOptions.map((option) => <option key={option}>{option}</option>)}</select></label>
            </div>
          </section>

          <section className="form-section">
            <div className="form-section-heading"><span>03</span><div><h2>Equipment and essentials</h2><p>Let us know what you already have available. Answer each item honestly.</p></div></div>
            <div className="washer-requirements">
              {requirements.map((item) => <fieldset className="washer-requirement" key={item.name}>
                <legend>{item.title} *</legend>
                <p>{item.detail}</p>
                <div className="washer-radio-row">
                  <label><input type="radio" name={item.name} value="yes" required /> Yes</label>
                  <label><input type="radio" name={item.name} value="no" /> No</label>
                  <label><input type="radio" name={item.name} value="plan-to-obtain" /> Can obtain</label>
                </div>
              </fieldset>)}
            </div>
          </section>

          <section className="form-section">
            <div className="form-section-heading"><span>04</span><div><h2>Experience and screening</h2><p>A little more about how you work.</p></div></div>
            <label className="form-field"><span>LAUNDRY EXPERIENCE</span><textarea name="experience" rows={4} placeholder="Tell us about your laundry experience, equipment capacity, or anything else that would help us get to know you." /></label>
            <label className="washer-consent">
              <input type="checkbox" name="backgroundCheckAgreement" required />
              <span><strong>Background-check requirement *</strong><small>I agree to complete a soft background check if required as part of WashMate provider onboarding. I understand this interest form does not run a background check or serve as formal screening authorization. WashMate will provide any required disclosures and separate authorization before screening.</small></span>
            </label>
          </section>

          <PolicyConsentSection enabled={policyConsent.enabled} ready={policyConsent.ready} accepted={policyConsent.accepted} alreadyAccepted={policyConsent.alreadyAccepted} onChange={policyConsent.setChecked} />
          <div className="form-submit-row"><p><span>🔒</span> Your application is submitted securely to WashMate for review. You must be signed in.</p><button className="button button-dark form-submit" type="submit" disabled={submitting || !policyConsent.ready || (policyConsent.enabled && !policyConsent.accepted)}>{submitting ? "Submitting…" : "Submit washer application"} <span>→</span></button></div>
          {submissionError && <p className="dispatch-notice" role="alert">{submissionError}</p>}
      </form>

        <aside className="booking-summary washer-summary">
          <span className="mini-label">BECOME A WASHMATE PRO</span>
          <h3>Good work.<br />Fresh opportunities.</h3>
          <p>Share the equipment and availability you have. Our provider process can then confirm service requirements and next steps.</p>
          <div className="washer-summary-points"><span>✳ Washer & dryer access</span><span>✳ Reliable transportation</span><span>✳ Mobile device</span><span>✳ Laundry supplies</span></div>
          <div className="summary-foot">Submitting interest does not guarantee acceptance or a work assignment.</div>
          <div className="summary-art">✳</div>
        </aside>
      </section>

      {submitted && <div className="review-overlay" role="dialog" aria-modal="true" aria-labelledby="washer-review-title">
        <div className="review-card"><button className="review-close" type="button" onClick={() => setSubmitted(false)} aria-label="Close confirmation">×</button><span className="mini-label">APPLICATION RECEIVED</span><h2 id="washer-review-title">Your application is submitted.</h2><p>WashMate has saved your washer application with pending review status.</p><p className="review-disclaimer">Application reference: {applicationId || "Submitted"}. Approval is not automatic. You will need an approved provider profile and service setup before the standard washer dispatch board can accept orders. No background check has been initiated.</p><button className="button button-dark" type="button" onClick={() => { setSubmitted(false); window.location.assign("/washer/onboarding"); }}>Continue washer onboarding</button></div>
      </div>}
    </main>
  );
}
