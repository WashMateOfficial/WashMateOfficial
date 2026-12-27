"use client";

import { useCallback, useEffect, useState } from "react";

type Application = {
  id: string; first_name: string; last_name: string; email: string; phone: string;
  city: string; state: string; postal_code: string; availability: string; experience: string | null;
  application_status: string; screening_status: string; authorized_at: string | null;
  screening_vendor: string | null; screening_reference: string | null; screening_completed_at: string | null;
  training_completed_at: string | null; training_slides_completed?: number; quiz_score: number | null; quiz_attempts: number;
  business_disclosure_version: string | null; business_disclosure_accepted_at: string | null;
  driver_license_uploaded_at: string | null; driver_license_url: string | null;
  machine_photo_url: string | null; uses_partner_laundromat: boolean; partner_laundromat_id: string | null;
  review_notes: string | null; created_at: string; provisional_clearance_until: string | null; provisional_clearance_reason: string | null; provisional_clearance_approved_at: string | null; provisional_identity_reviewed_at: string | null; provisional_clearance_approved_by: string | null; provisional_identity_reviewed_by: string | null;
};

export default function WasherAdminDashboard() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [vendor, setVendor] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [provisionalReason, setProvisionalReason] = useState("");
  const [provisionalDays, setProvisionalDays] = useState("14");
  const [identityReviewed, setIdentityReviewed] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/washers", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load washer applications.");
      setApplications(result.applications ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load washer applications.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(applicationId: string, action: string) {
    setBusy(applicationId); setMessage(""); setError("");
    try {
      const response = await fetch("/api/admin/washers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId, action, screeningVendor: vendor, screeningReference: reference, notes, reason: provisionalReason, durationDays: Number(provisionalDays), manualIdentityReviewed: identityReviewed }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Washer application update failed.");
      setMessage(action === "approve" ? "Washer approved. Complete service location and Square setup before dispatch." : action === "approve_provisional" ? "Temporary provisional clearance recorded. The washer is not marked background-checked." : "Washer application updated.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Washer application update failed.");
    } finally { setBusy(null); }
  }

  return <section className="dispatch-content wrap" style={{ maxWidth: 1100 }}>
    <div className="dispatch-panel">
      <div className="dispatch-panel-heading"><div><span className="mini-label">WASHER ADMINISTRATION</span><h2>Application review queue</h2></div><span className="dispatch-count">{applications.length} applications</span></div>
      <p className="dispatch-help">Review onboarding, screening evidence, training, identity documentation, and machine or partner-laundromat records. Approval is blocked until every required item is complete. Driver&apos;s-license documents are exposed only through short-lived administrator links.</p>
      {loading ? <p className="dispatch-empty">Loading applications…</p> : applications.length === 0 ? <p className="dispatch-empty">No washer applications found.</p> : applications.map(app => <article key={app.id} style={{ borderTop: "1px solid #e5ebe5", padding: "22px 0", display: "grid", gap: 12 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
          <div><h3 style={{ margin: 0 }}>{app.first_name} {app.last_name}</h3><p style={{ margin: "4px 0", color: "#637168" }}>{app.city}, {app.state} {app.postal_code} · Submitted {new Date(app.created_at).toLocaleDateString()}</p><small>{app.email} · {app.phone}</small></div>
          <div style={{ textAlign: "right" }}><strong>{app.application_status.replaceAll("_", " ")}</strong><p style={{ margin: 4, color: "#637168" }}>Screening: {app.screening_status.replaceAll("_", " ")}</p></div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10, fontSize: 13 }}>
          <span>Training: <strong>{app.training_slides_completed === 6 ? "6 of 6 slides complete" : `${app.training_slides_completed ?? 0} of 6 slides complete`}</strong></span>
          <span>Quiz: <strong>{app.quiz_score === null ? "Not taken" : `${app.quiz_score}% · ${app.quiz_attempts} attempt(s)`}</strong></span>
          <span>Background authorization: <strong>{app.authorized_at ? "Recorded" : "Missing"}</strong></span>
          <span>Provisional clearance: <strong>{app.provisional_clearance_until && new Date(app.provisional_clearance_until) > new Date() ? `Active until ${new Date(app.provisional_clearance_until).toLocaleDateString()}` : app.provisional_clearance_until ? "Expired" : "Not active"}</strong></span>
          <span>Screening result: <strong>{app.screening_completed_at ? "Recorded" : "Missing"}</strong></span>
          <span>Business disclosure: <strong>{app.business_disclosure_version ?? "Not accepted"}</strong></span>
          <span>Driver&apos;s license: <strong>{app.driver_license_uploaded_at ? "Uploaded" : "Missing"}</strong></span>
          <span>Equipment: <strong>{app.uses_partner_laundromat ? "Partner laundromat" : app.machine_photo_url ? "Machine photo uploaded" : "Missing"}</strong></span>
        </div>
        {app.provisional_clearance_reason && <p className="dispatch-help"><strong>Provisional exception reason:</strong> {app.provisional_clearance_reason}<br />Approved: {app.provisional_clearance_approved_at ? new Date(app.provisional_clearance_approved_at).toLocaleString() : "—"} · Identity review: {app.provisional_identity_reviewed_at ? "Recorded" : "Missing"}</p>}{app.experience && <p className="dispatch-help">{app.experience}</p>}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {app.driver_license_url && <a className="button button-light" href={app.driver_license_url} target="_blank" rel="noreferrer">Review driver&apos;s license</a>}
          {app.machine_photo_url && <a className="button button-light" href={app.machine_photo_url} target="_blank" rel="noreferrer">Review machine photo</a>}
        </div>
        {app.application_status !== "rejected" && (app.application_status !== "approved" || app.screening_status !== "clear" || !app.authorized_at) && <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
            <label className="form-field"><span>SCREENING PROVIDER</span><input value={vendor} onChange={e => setVendor(e.target.value)} placeholder="Screening provider" /></label>
            <label className="form-field"><span>SCREENING REPORT REFERENCE</span><input value={reference} onChange={e => setReference(e.target.value)} placeholder="Report ID (not SSN)" /></label>
            <label className="form-field"><span>REVIEW NOTES / REJECTION REASON</span><input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Required for rejection" /></label>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button className="button button-light" type="button" disabled={busy === app.id} onClick={() => void act(app.id, "under_review")}>Mark under review</button>
            <button className="button button-light" type="button" disabled={busy === app.id || !vendor.trim() || !reference.trim()} onClick={() => void act(app.id, "screening_clear")}>Record clear screening result</button>
            <button className="button button-light" type="button" disabled={busy === app.id || !notes.trim()} onClick={() => void act(app.id, "reject")}>Reject application</button>
            <button className="button button-dark" type="button" disabled={busy === app.id} onClick={() => void act(app.id, "approve")}>Approve washer</button>
            <div style={{ border: "1px solid #e5b96b", borderRadius: 12, padding: 14, display: "grid", gap: 10, width: "100%" }}>
              <strong>Temporary founding-washer exception</strong>
              <p className="dispatch-help">This does not mark the applicant background-checked. It is an auditable, expiring pilot clearance, limited to three active washers and 7 or 14 days. Identity document review, training, quiz, equipment evidence, and disclosure acknowledgment remain required.</p>
              <label className="equipment-check"><input type="checkbox" checked={identityReviewed} onChange={e => setIdentityReviewed(e.target.checked)} /><span><strong>I personally reviewed this applicant&apos;s identity document.</strong><small>Do not tick this unless you actually inspected the uploaded document and matched it to the applicant.</small></span></label>
              <label className="form-field"><span>EXCEPTION DURATION</span><select value={provisionalDays} onChange={e => setProvisionalDays(e.target.value)}><option value="7">7 days</option><option value="14">14 days</option></select></label>
              <label className="form-field"><span>WHY IS THIS STARTUP EXCEPTION NEEDED? (20+ CHARACTERS)</span><textarea value={provisionalReason} onChange={e => setProvisionalReason(e.target.value)} rows={2} placeholder="Example: Founding washer for supervised initial pilot while formal screening setup is completed." /></label>
              <button className="button button-light" type="button" disabled={busy === app.id || !identityReviewed || provisionalReason.trim().length < 20} onClick={() => void act(app.id, "approve_provisional")}>Grant temporary provisional clearance</button>
            </div>
          </div>
        </>}
      </article>)}
    </div>
    {message && <p className="dispatch-notice" role="status">{message}</p>}
    {error && <p className="dispatch-notice" role="alert">{error}</p>}
  </section>;
}
