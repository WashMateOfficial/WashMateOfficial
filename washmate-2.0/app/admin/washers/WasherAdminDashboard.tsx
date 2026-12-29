"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Application = {
  id: string; first_name: string; last_name: string; email: string; phone: string;
  city: string; state: string; postal_code: string; availability: string; experience: string | null;
  application_status: string; screening_status: string; authorized_at: string | null;
  screening_vendor: string | null; screening_reference: string | null; screening_completed_at: string | null;
  training_completed_at: string | null; training_slides_completed?: number; quiz_score: number | null; quiz_passed_at: string | null; quiz_attempts: number;
  business_disclosure_version: string | null; business_disclosure_accepted_at: string | null;
  driver_license_uploaded_at: string | null; driver_license_url: string | null;
  machine_photo_url: string | null; uses_partner_laundromat: boolean; partner_laundromat_id: string | null; partner_access_approved?: boolean;
  review_notes: string | null; created_at: string; provisional_clearance_until: string | null; provisional_clearance_reason: string | null; provisional_clearance_approved_at: string | null; provisional_identity_reviewed_at: string | null; provisional_clearance_approved_by: string | null; provisional_identity_reviewed_by: string | null;
};

type QueueFilter = "all" | "needs-review" | "graduated";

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
  const [filter, setFilter] = useState<QueueFilter>("all");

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

  const counts = useMemo(() => ({
    total: applications.length,
    graduated: applications.filter(app => app.application_status === "approved").length,
    courseComplete: applications.filter(app => (app.training_slides_completed ?? 0) === 6).length,
    awaiting: applications.filter(app => app.application_status !== "approved" && app.application_status !== "rejected").length,
  }), [applications]);

  const visibleApplications = useMemo(() => applications.filter(app => {
    if (filter === "graduated") return app.application_status === "approved";
    if (filter === "needs-review") return app.application_status !== "approved" && app.application_status !== "rejected";
    return true;
  }), [applications, filter]);

  async function act(applicationId: string, action: string) {
    setBusy(applicationId); setMessage(""); setError("");
    try {
      const response = await fetch("/api/admin/washers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId, action, screeningVendor: vendor, screeningReference: reference, notes, reason: provisionalReason, durationDays: Number(provisionalDays), manualIdentityReviewed: identityReviewed }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Washer application update failed.");
      setMessage(action === "graduate" ? "Washer graduated. The account has been approved for the washer order-taking workflow." : action === "approve_provisional" ? "Temporary provisional clearance recorded. The washer is not marked background-checked." : "Washer application updated.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Washer application update failed.");
    } finally { setBusy(null); }
  }

  const graduationChecks = (app: Application) => [
    { label: "Reading course", complete: (app.training_slides_completed ?? 0) === 6, detail: `${app.training_slides_completed ?? 0}/6 slides` },
    { label: "Knowledge quiz", complete: app.quiz_passed_at !== null && Number(app.quiz_score ?? 0) >= 80, detail: app.quiz_score === null ? "Not taken" : `${app.quiz_score}% · ${app.quiz_attempts} attempt(s)` },
    { label: "Screening authorization", complete: Boolean(app.authorized_at), detail: app.authorized_at ? "Recorded" : "Missing" },
    { label: "Clear screening result", complete: app.screening_status === "clear" && Boolean(app.screening_completed_at), detail: app.screening_status.replaceAll("_", " ") },
    { label: "Approved washer agreement", complete: app.business_disclosure_version === "washmate-provider-disclosure-v1" && Boolean(app.business_disclosure_accepted_at), detail: app.business_disclosure_version ?? "Missing" },
    { label: "Identity document", complete: Boolean(app.driver_license_uploaded_at), detail: app.driver_license_uploaded_at ? "Uploaded" : "Missing" },
    { label: "Equipment / partner", complete: Boolean(app.machine_photo_url || (app.uses_partner_laundromat && app.partner_access_approved)), detail: app.uses_partner_laundromat ? (app.partner_access_approved ? "Partner access approved" : "Partner access pending") : app.machine_photo_url ? "Machine photo uploaded" : "Missing" },
  ];

  return <section className="dispatch-content wrap" style={{ maxWidth: 1100 }}>
    <div className="dispatch-panel">
      <div className="dispatch-panel-heading">
        <div><span className="mini-label">WASHMATE OPERATIONS</span><h2>Washer graduation center</h2></div>
        <button className="button button-light" type="button" onClick={() => void refresh()} disabled={loading}>Refresh queue</button>
      </div>
      <p className="dispatch-help">Track every applicant from training through final review. Use the graduation action only when the server confirms every required check; successful graduation approves the washer application for the order-taking workflow.</p>
      <p className="dispatch-help"><strong>Approval and payouts are separate steps:</strong> Stripe payout setup is not required to approve a washer application. After approval, the washer can connect Stripe. Claiming paid customer orders remains restricted until the washer has the required active payout capability.</p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, margin: "18px 0" }}>
        {[
          { label: "Total applicants", value: counts.total },
          { label: "Awaiting review", value: counts.awaiting },
          { label: "Course completed", value: counts.courseComplete },
          { label: "Graduated", value: counts.graduated },
        ].map(item => <div key={item.label} style={{ background: "#f4f7f3", borderRadius: 12, padding: 16 }}>
          <small style={{ color: "#637168" }}>{item.label}</small><div style={{ fontSize: 26, fontWeight: 750 }}>{item.value}</div>
        </div>)}
      </div>

      <div role="group" aria-label="Filter washer applications" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "12px 0 20px" }}>
        {([
          ["all", "All applicants"],
          ["needs-review", "Needs review"],
          ["graduated", "Graduated"],
        ] as const).map(([value, label]) => <button key={value} className={filter === value ? "button button-dark" : "button button-light"} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
      </div>

      {loading ? <p className="dispatch-empty">Loading washer applications…</p> : visibleApplications.length === 0 ? <p className="dispatch-empty">No applicants in this view.</p> : visibleApplications.map(app => {
        const checks = graduationChecks(app);
        const passed = checks.filter(check => check.complete).length;
        const graduated = app.application_status === "approved";
        return <article key={app.id} style={{ borderTop: "1px solid #e5ebe5", padding: "22px 0", display: "grid", gap: 14 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
            <div>
              <h3 style={{ margin: 0 }}>{app.first_name} {app.last_name}</h3>
              <p style={{ margin: "4px 0", color: "#637168" }}>{app.city}, {app.state} {app.postal_code} · Submitted {new Date(app.created_at).toLocaleDateString()}</p>
              <small>{app.email} · {app.phone}</small>
            </div>
            <div style={{ textAlign: "right" }}>
              <strong>{graduated ? "Graduated · order-taking approved" : app.application_status.replaceAll("_", " ")}</strong>
              <p style={{ margin: 4, color: "#637168" }}>Screening: {app.screening_status.replaceAll("_", " ")}</p>
              <small>{passed} of {checks.length} visible checks complete</small>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 8 }}>
            {checks.map(check => <div key={check.label} style={{ display: "flex", justifyContent: "space-between", gap: 8, border: "1px solid #e5ebe5", borderRadius: 9, padding: "10px 12px", fontSize: 13 }}>
              <span>{check.complete ? "✓" : "○"} {check.label}</span><strong>{check.detail}</strong>
            </div>)}
          </div>

          {app.provisional_clearance_reason && <p className="dispatch-help"><strong>Provisional exception:</strong> {app.provisional_clearance_reason}<br />Approved: {app.provisional_clearance_approved_at ? new Date(app.provisional_clearance_approved_at).toLocaleString() : "—"} · Identity review: {app.provisional_identity_reviewed_at ? "Recorded" : "Missing"}</p>}
          {app.experience && <p className="dispatch-help">{app.experience}</p>}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            {app.driver_license_url && <a className="button button-light" href={app.driver_license_url} target="_blank" rel="noreferrer">Review driver&apos;s license</a>}
            {app.machine_photo_url && <a className="button button-light" href={app.machine_photo_url} target="_blank" rel="noreferrer">Review machine photo</a>}
          </div>

          {!graduated && app.application_status !== "rejected" && <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
              <label className="form-field"><span>SCREENING PROVIDER</span><input value={vendor} onChange={e => setVendor(e.target.value)} placeholder="Screening provider" /></label>
              <label className="form-field"><span>SCREENING REPORT REFERENCE</span><input value={reference} onChange={e => setReference(e.target.value)} placeholder="Report ID (not SSN)" /></label>
              <label className="form-field"><span>REVIEW NOTES / REJECTION REASON</span><input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Required for rejection" /></label>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <button className="button button-light" type="button" disabled={busy === app.id} onClick={() => void act(app.id, "under_review")}>Mark under review</button>
              <button className="button button-light" type="button" disabled={busy === app.id || !vendor.trim() || !reference.trim()} onClick={() => void act(app.id, "screening_clear")}>Record clear screening result</button>
              <button className="button button-light" type="button" disabled={busy === app.id || !notes.trim()} onClick={() => void act(app.id, "reject")}>Reject application</button>
              <button className="button button-dark" type="button" disabled={busy === app.id} onClick={() => void act(app.id, "graduate")}>{busy === app.id ? "Reviewing…" : "Graduate to order taking →"}</button>
            </div>
            <div style={{ border: "1px solid #e5b96b", borderRadius: 12, padding: 14, display: "grid", gap: 10 }}>
              <strong>Temporary founding-washer exception</strong>
              <p className="dispatch-help">This does not mark the applicant background-checked. It is an auditable, expiring pilot clearance, limited to three active washers and 7 or 14 days. Identity document review, training, quiz, equipment evidence, and disclosure acknowledgment remain required.</p>
              <label className="equipment-check"><input type="checkbox" checked={identityReviewed} onChange={e => setIdentityReviewed(e.target.checked)} /><span><strong>I personally reviewed this applicant&apos;s identity document.</strong><small>Do not tick this unless you actually inspected the uploaded document and matched it to the applicant.</small></span></label>
              <label className="form-field"><span>EXCEPTION DURATION</span><select value={provisionalDays} onChange={e => setProvisionalDays(e.target.value)}><option value="7">7 days</option><option value="14">14 days</option></select></label>
              <label className="form-field"><span>WHY IS THIS STARTUP EXCEPTION NEEDED? (20+ CHARACTERS)</span><textarea value={provisionalReason} onChange={e => setProvisionalReason(e.target.value)} rows={2} placeholder="Example: Founding washer for supervised initial pilot while formal screening setup is completed." /></label>
              <button className="button button-light" type="button" disabled={busy === app.id || !identityReviewed || provisionalReason.trim().length < 20} onClick={() => void act(app.id, "approve_provisional")}>Grant temporary provisional clearance</button>
            </div>
          </>}
        </article>;
      })}
    </div>
    {message && <p className="dispatch-notice" role="status">{message}</p>}
    {error && <p className="dispatch-notice" role="alert">{error}</p>}
  </section>;
}
