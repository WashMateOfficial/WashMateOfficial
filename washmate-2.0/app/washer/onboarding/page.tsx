"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Partner = { id: string; business_name: string; address: Record<string, unknown> | null };
type OnboardingData = {
  application: {
    first_name: string; last_name: string; application_status: string; screening_status: string;
    training_completed_at: string | null; quiz_score: number | null; quiz_attempts: number;
    business_disclosure_accepted_at: string | null; driver_license_uploaded_at: string | null;
    machine_photo_object_path: string | null; uses_partner_laundromat: boolean; partner_laundromat_id: string | null;
  };
  partnerOptions: Partner[];
  disclosureStatus: string;
};

const questions = [
  { prompt: "What should you do before washing a customer's items?", options: [{ value: "care-label", label: "Check care labels and special instructions" }, { value: "guess", label: "Use the same cycle for every load" }, { value: "mix", label: "Mix all colors together" }] },
  { prompt: "How should you sort a mixed laundry load?", options: [{ value: "sort-colors", label: "Separate by color and fabric type" }, { value: "all-together", label: "Keep everything together to save time" }, { value: "whites-only", label: "Wash everything as whites" }] },
  { prompt: "How full should a washer be?", options: [{ value: "avoid-overload", label: "Leave room for items to move and clean properly" }, { value: "pack-tight", label: "Pack it tightly to fit more clothes" }, { value: "overfill", label: "Fill above the machine's rated capacity" }] },
  { prompt: "How should you choose water temperature and drying settings?", options: [{ value: "follow-care-settings", label: "Follow care labels and product directions" }, { value: "hot-always", label: "Always use the hottest setting" }, { value: "guess-settings", label: "Choose settings without checking fabric" }] },
  { prompt: "How should you fold and separate completed customer orders?", options: [{ value: "clean-folding-surface", label: "Use a clean surface and keep each customer's order separate" }, { value: "shared-pile", label: "Combine orders on one table" }, { value: "floor", label: "Fold on any available surface" }] },
  { prompt: "What should happen before an order is marked complete?", options: [{ value: "final-quality-check", label: "Perform a final quality check of cleanliness, dryness, and order separation" }, { value: "skip-check", label: "Mark it complete as soon as the dryer stops" }, { value: "combine-orders", label: "Combine completed orders before packaging" }] },
];

export default function WasherOnboardingPage() {
  const [data, setData] = useState<OnboardingData | null>(null);
  const [answers, setAnswers] = useState<string[]>(Array(questions.length).fill(""));
  const [typedName, setTypedName] = useState("");
  const [disclosureAccepted, setDisclosureAccepted] = useState(false);
  const [usesPartner, setUsesPartner] = useState(false);
  const [partnerId, setPartnerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const response = await fetch("/api/washer/onboarding", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load onboarding.");
    setData(result);
    setUsesPartner(Boolean(result.application.uses_partner_laundromat));
    setPartnerId(result.application.partner_laundromat_id ?? "");
  }

  useEffect(() => { void refresh().catch((e) => setError(e instanceof Error ? e.message : "Could not load onboarding.")); }, []);

  async function upload(kind: "license" | "machine", file?: File) {
    if (!file) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", file);
      const response = await fetch("/api/washer/onboarding/documents", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Upload failed.");
      setMessage(kind === "license" ? "Driver's-license document uploaded to private storage." : "Machine photo uploaded to private storage.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally { setBusy(false); }
  }

  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/washer/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers,
          typedName,
          businessDisclosureAccepted: disclosureAccepted,
          usesPartnerLaundromat: usesPartner,
          partnerLaundromatId: usesPartner ? partnerId : null,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save onboarding.");
      setMessage(result.message + (result.disclosureStatus === "draft_recorded_not_approved_for_production" ? " Your acknowledgment is saved as a development draft only. It is not a final legal agreement and does not authorize production work." : ""));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save onboarding.");
    } finally { setBusy(false); }
  }

  return <main className="booking-page washer-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
    <section className="booking-page-intro wrap">
      <span className="eyebrow"><span className="eyebrow-dot" /> WASHER ONBOARDING</span>
      <h1>Prepare to deliver<br /><em>excellent care.</em></h1>
      <p>Complete the training, quiz, equipment documentation, and required reviews before WashMate activates your washer access.</p>
    </section>
    <section className="dispatch-content wrap" style={{ maxWidth: 900 }}>
      {!data ? <p className="dispatch-empty">Loading onboarding…</p> : <>
        <div className="dispatch-panel">
          <span className="mini-label">YOUR APPLICATION</span>
          <h2>{data.application.first_name} {data.application.last_name}</h2>
          <p className="dispatch-help">Application status: <strong>{data.application.application_status.replaceAll("_", " ")}</strong> · Background screening: <strong>{data.application.screening_status.replaceAll("_", " ")}</strong></p>
          <p className="dispatch-help">A separate background-check disclosure and authorization will be provided before a screening is ordered. The interest-form acknowledgment is not formal screening authorization. Do not enter a Social Security number or upload other identity numbers in this page.</p>
        </div>

        <div className="dispatch-panel">
          <span className="mini-label">01 · WASHING & FOLDING TUTORIAL</span>
          <h2>WashMate quality standards</h2>
          <ol style={{ lineHeight: 1.8, paddingLeft: 22 }}>
            <li><strong>Read the care label.</strong> Check fabric, temperature, bleach, and drying instructions. Flag unclear or damaged items before washing.</li>
            <li><strong>Sort carefully.</strong> Separate whites, darks, colors, and delicate fabrics. Keep every customer&apos;s order separate from other orders.</li>
            <li><strong>Protect the machine.</strong> Respect rated capacity, leave room for movement, and never overload a machine.</li>
            <li><strong>Use appropriate products and settings.</strong> Follow garment labels and detergent directions. Never mix cleaning chemicals.</li>
            <li><strong>Dry and inspect.</strong> Use suitable heat, check that items are fully dry, and set aside anything damaged or unusual for support review.</li>
            <li><strong>Fold and package hygienically.</strong> Clean the folding surface, wash hands, keep completed orders separate, and package each order securely.</li>
            <li><strong>Protect customer privacy.</strong> Use customer information only to complete the assigned order. Never photograph, share, or retain customer details outside WashMate.</li>
          </ol>
        </div>

        <div className="dispatch-panel">
          <span className="mini-label">02 · REQUIRED KNOWLEDGE CHECK</span>
          <h2>Training quiz</h2>
          <p className="dispatch-help">Six questions. You need at least 5 correct (83%) to pass. You can retry.</p>
          {questions.map((question, index) => <fieldset key={question.prompt} style={{ border: 0, borderTop: "1px solid #e5ebe5", padding: "16px 0" }}>
            <legend style={{ fontWeight: 700, marginBottom: 10 }}>{index + 1}. {question.prompt}</legend>
            <div style={{ display: "grid", gap: 8 }}>
              {question.options.map(option => <label key={option.value} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <input type="radio" name={`quiz-${index}`} value={option.value} checked={answers[index] === option.value} onChange={() => setAnswers(current => current.map((v, i) => i === index ? option.value : v))} />
                <span>{option.label}</span>
              </label>)}
            </div>
          </fieldset>)}
          {data.application.quiz_score !== null && <p className="dispatch-help"><strong>Latest quiz result:</strong> {data.application.quiz_score}% · Attempts: {data.application.quiz_attempts}. {data.application.training_completed_at ? "Verified training completion is on record." : "The required 30-minute training video is not yet available; passing this quiz alone does not complete training or authorize orders."}</p>}
        </div>

        <div className="dispatch-panel">
          <span className="mini-label">03 · IDENTITY & EQUIPMENT</span>
          <h2>Verification documents</h2>
          <p className="dispatch-help">Uploads are stored in a private WashMate bucket. Only authorized WashMate administrators can generate short-lived review links.</p>
          <label className="form-field"><span>DRIVER&apos;S LICENSE *</span><input type="file" accept="image/jpeg,image/png,application/pdf" onChange={e => void upload("license", e.target.files?.[0])} disabled={busy} /></label>
          <p className="dispatch-help">{data.application.driver_license_uploaded_at ? "Driver's-license document received." : "Required before final approval. Upload a clear image or PDF."}</p>
          <label className="equipment-check"><input type="checkbox" checked={usesPartner} onChange={e => setUsesPartner(e.target.checked)} /><span><strong>I will use a WashMate partner laundromat</strong><small>Select this option instead of uploading a photo of your own machine. Partner access must be approved separately.</small></span></label>
          {usesPartner ? <label className="form-field"><span>PARTNER WASH HOUSE *</span><select value={partnerId} onChange={e => setPartnerId(e.target.value)}><option value="">Select an approved partner</option>{data.partnerOptions.map(partner => <option key={partner.id} value={partner.id}>{partner.business_name}</option>)}</select></label> :
            <label className="form-field"><span>PHOTO OF INTENDED WASHING MACHINE *</span><input type="file" accept="image/jpeg,image/png" onChange={e => void upload("machine", e.target.files?.[0])} disabled={busy} /></label>}
          {data.application.machine_photo_object_path && !usesPartner && <p className="dispatch-help">Machine photo received.</p>}
        </div>

        <div className="dispatch-panel">
          <span className="mini-label">04 · BUSINESS DISCLOSURE</span>
          <h2>Washer standards and acknowledgment</h2>
          <p className="dispatch-help">This is a working draft acknowledgment for preview testing, not a final legal agreement. It summarizes the standards WashMate intends to require: follow order instructions and care labels; keep customer property and information secure; maintain clean equipment and work areas; report loss, damage, delays, or safety concerns promptly; do not subcontract or share customer orders; follow WashMate service, return-time, and communication standards; and understand that account access may be paused for unresolved quality or safety issues.</p>
          <p className="dispatch-help"><strong>Important:</strong> This draft has not been approved as a binding independent-contractor, liability, insurance, or indemnity agreement. WashMate must replace it with counsel-reviewed terms before approving washers for real customer orders.</p>
          <label className="equipment-check"><input type="checkbox" checked={disclosureAccepted} onChange={e => setDisclosureAccepted(e.target.checked)} /><span><strong>I have read and acknowledge this draft washer disclosure.</strong><small>Draft acceptance is recorded for development testing only.</small></span></label>
          <label className="form-field"><span>TYPE YOUR FULL NAME</span><input value={typedName} onChange={e => setTypedName(e.target.value)} placeholder={`${data.application.first_name} ${data.application.last_name}`} /></label>
        </div>

        <div className="dispatch-panel">
          <span className="mini-label">05 · NEXT REQUIRED REVIEW</span>
          <h2>Background screening</h2>
          <p className="dispatch-help">WashMate has not ordered a background check yet. The formal disclosure, standalone authorization, screening-provider connection, and result review still need to be completed. Your application cannot be approved or receive orders until this is complete.</p>
          <p className="dispatch-help">After the screening and final legal agreements are configured, an administrator will review your completed onboarding. Approval is never automatic.</p>
        </div>

        <button className="button button-dark" type="button" disabled={busy || answers.some(answer => !answer) || (usesPartner && !partnerId) || (disclosureAccepted && typedName.trim().toLowerCase() !== `${data.application.first_name} ${data.application.last_name}`.trim().toLowerCase())} onClick={() => void save()}>{busy ? "Saving…" : "Save training and onboarding progress →"}</button>
      </>}
      {message && <p className="dispatch-notice" role="status">{message}</p>}
      {error && <p className="dispatch-notice" role="alert">{error}</p>}
    </section>
  </main>;
}
