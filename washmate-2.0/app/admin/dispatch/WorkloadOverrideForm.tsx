"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "../../../lib/supabase/client";

function dateValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export default function WorkloadOverrideForm() {
  const supabase = useMemo(() => createClient(), []);
  const [providerId, setProviderId] = useState("");
  const [pickupDate, setPickupDate] = useState(() => dateValue(new Date(Date.now() + 86400000)));
  const [limit, setLimit] = useState("160");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const { error } = await supabase.rpc("admin_set_washer_daily_workload_override", {
      p_provider_id: providerId.trim(),
      p_pickup_date: pickupDate,
      p_daily_limit_lbs: Number(limit),
      p_reason: reason.trim(),
    });
    setNotice(error ? error.message : "Daily workload exception saved. The 200 lb absolute ceiling remains enforced.");
    if (!error) setReason("");
    setBusy(false);
  }

  return (
    <section className="dispatch-panel workload-admin-panel">
      <span className="mini-label">ADMINISTRATOR CONTROL</span>
      <h2>Approve a one-day workload exception</h2>
      <p className="dispatch-help">The standard limit is 120 lb. An administrator can approve a documented limit from 121–200 lb for one washer on one pickup date. The 200 lb ceiling cannot be overridden.</p>
      <form className="workload-override-form" onSubmit={(event) => void submit(event)}>
        <label className="form-field"><span>WASHER PROFILE ID</span><input value={providerId} onChange={(event) => setProviderId(event.target.value)} required placeholder="Washer user UUID" /></label>
        <div className="equipment-grid">
          <label className="form-field"><span>PICKUP DATE</span><input type="date" value={pickupDate} onChange={(event) => setPickupDate(event.target.value)} required /></label>
          <label className="form-field"><span>APPROVED DAILY LIMIT (LB)</span><input type="number" min="121" max="200" step="1" value={limit} onChange={(event) => setLimit(event.target.value)} required /></label>
        </div>
        <label className="form-field"><span>REASON FOR EXCEPTION</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={10} maxLength={1000} required rows={3} placeholder="Document the reason for approving additional daily capacity." /></label>
        <button className="button button-dark" type="submit" disabled={busy || !providerId.trim() || !pickupDate || Number(limit)<121 || Number(limit)>200 || reason.trim().length<10}>{busy ? "Saving…" : "Save workload exception →"}</button>
      </form>
      {notice && <p className="dispatch-notice" role="status">{notice}</p>}
    </section>
  );
}
