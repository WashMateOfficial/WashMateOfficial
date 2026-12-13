"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "../../../lib/supabase/client";

type Application = {
  id: string;
  business_name: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  address: Record<string, string>;
  latitude: number | null;
  longitude: number | null;
  description: string | null;
  status: string;
  review_notes: string | null;
  created_at: string;
};

export default function AdminLaundromatReviewPage() {
  const supabase = useMemo(() => createClient(), []);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [coordinates, setCoordinates] = useState<Record<string, { latitude: string; longitude: string }>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setNotice("");
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setAuthorized(false);
      setNotice("Please sign in with an administrator account.");
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || profile?.role !== "admin") {
      setAuthorized(false);
      setNotice("This page is restricted to WashMate administrators.");
      return;
    }

    setAuthorized(true);
    const { data, error } = await supabase.rpc("admin_list_laundromat_applications");
    if (error) {
      setNotice(error.message);
      return;
    }
    setApplications((data ?? []) as Application[]);
  }, [supabase]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function review(application: Application, decision: "approved" | "rejected") {
    setBusyId(application.id);
    setNotice("");

    try {
      const coords = coordinates[application.id] ?? { latitude: "", longitude: "" };
      const latitude = Number(coords.latitude);
      const longitude = Number(coords.longitude);

      if (decision === "approved" && (
        !coords.latitude.trim() || !coords.longitude.trim() ||
        !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
      )) {
        setNotice("Enter verified latitude and longitude before approving this location.");
        return;
      }

      const { error } = await supabase.rpc("admin_review_laundromat_application", {
        p_partner_id: application.id,
        p_decision: decision,
        p_review_notes: notes[application.id] ?? null,
        p_latitude: decision === "approved" ? latitude : null,
        p_longitude: decision === "approved" ? longitude : null,
      });

      if (error) {
        setNotice(error.message);
      } else {
        setNotice(decision === "approved"
          ? "Laundromat approved. Its verified location can now be considered for capacity matching."
          : "Laundromat application rejected.");
        await refresh();
      }
    } catch {
      setNotice("We couldn't save this review because of a connection or server error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="booking-page washer-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/account">← My account</Link>
      </nav>
      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE ADMIN</span>
        <h1>Partner <em>review.</em></h1>
        <p>Review laundromat applications, verify business locations, and approve eligible partners for the directory.</p>
      </section>
      <section className="dispatch-content wrap">
        {authorized === null ? <div className="dispatch-panel"><p className="dispatch-empty">Checking administrator access…</p></div> : null}
        {authorized === false ? <div className="dispatch-panel"><h2>Administrator access required</h2><p className="dispatch-help">This review area is only available to accounts whose WashMate profile has been assigned the admin role through a trusted administrative process.</p></div> : null}
        {authorized === true ? (
          <div className="dispatch-panel">
            <div className="dispatch-panel-heading">
              <div><span className="mini-label">PARTNER APPLICATIONS</span><h2>Review queue</h2></div>
              <span className="dispatch-count">{applications.filter(a => a.status === "pending" || a.status === "under_review").length} awaiting review</span>
            </div>
            {applications.length === 0 ? <p className="dispatch-empty">There are no laundromat applications yet.</p> : applications.map(application => {
              const address = application.address ?? {};
              const awaitingReview = application.status === "pending" || application.status === "under_review";
              const coord = coordinates[application.id] ?? { latitude: "", longitude: "" };
              return (
                <article className="equipment-item" key={application.id} style={{ display: "block", marginTop: 18 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                    <div>
                      <strong>{application.business_name}</strong>
                      <small>Status: {application.status.replaceAll("_", " ")} · Submitted {new Date(application.created_at).toLocaleDateString()}</small>
                    </div>
                  </div>
                  <div style={{ display: "grid", gap: 6, marginTop: 14 }}>
                    <p><strong>Contact:</strong> {application.contact_name} · {application.contact_email} · {application.contact_phone}</p>
                    <p><strong>Address:</strong> {[address.address_line1, address.city, address.state, address.postal_code].filter(Boolean).join(", ")}</p>
                    {application.description ? <p><strong>Details:</strong> {application.description}</p> : null}
                    {application.review_notes ? <p><strong>Previous review note:</strong> {application.review_notes}</p> : null}
                  </div>
                  {awaitingReview ? (
                    <div className="equipment-form" style={{ marginTop: 18 }}>
                      <p className="dispatch-help">Approval requires you to verify the business address and enter its coordinates. These coordinates are used to determine whether partner machines are eligible for nearby washer capacity matching.</p>
                      <div className="equipment-grid">
                        <label className="form-field"><span>VERIFIED LATITUDE</span><input type="number" step="any" min="-90" max="90" value={coord.latitude} onChange={e => setCoordinates(current => ({ ...current, [application.id]: { ...coord, latitude: e.target.value } }))} placeholder="e.g. 39.0997" /></label>
                        <label className="form-field"><span>VERIFIED LONGITUDE</span><input type="number" step="any" min="-180" max="180" value={coord.longitude} onChange={e => setCoordinates(current => ({ ...current, [application.id]: { ...coord, longitude: e.target.value } }))} placeholder="e.g. -94.5786" /></label>
                      </div>
                      <label className="form-field"><span>REVIEW NOTES (OPTIONAL)</span><textarea rows={3} value={notes[application.id] ?? ""} onChange={e => setNotes(current => ({ ...current, [application.id]: e.target.value }))} maxLength={2000} placeholder="Record verification notes or the reason for rejection." /></label>
                      <div className="equipment-actions">
                        <button type="button" disabled={busyId === application.id} onClick={() => void review(application, "approved")}>{busyId === application.id ? "Saving…" : "Approve partner"}</button>
                        <button type="button" disabled={busyId === application.id} onClick={() => void review(application, "rejected")}>Reject application</button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : null}
        {notice ? <p className="dispatch-notice" role="status">{notice}</p> : null}
      </section>
    </main>
  );
}
