"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "../../../lib/supabase/client";

type Machine = { id: string; label: string; machine_type: string; capacity_lbs: number; supports_bedding: boolean; supports_comforters: boolean; active: boolean };

export default function WasherEquipmentPage() {
  const supabase = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState<string | null>(null);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [label, setLabel] = useState("My washer");
  const [capacity, setCapacity] = useState("20");
  const [machineType, setMachineType] = useState("home");
  const [bedding, setBedding] = useState(false);
  const [comforters, setComforters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { window.location.assign("/auth"); return; }
    setUserId(user.id);
    const { data, error } = await supabase.from("washer_equipment").select("*").eq("provider_id", user.id).order("created_at");
    if (error) setNotice(error.message); else setMachines((data ?? []) as Machine[]);
  }, [supabase]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function addMachine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId) return;
    setBusy(true); setNotice("");
    const { error } = await supabase.from("washer_equipment").insert({
      provider_id: userId, label: label.trim(), capacity_lbs: Number(capacity),
      machine_type: machineType, supports_bedding: bedding, supports_comforters: comforters, active: true,
    });
    if (error) setNotice(error.message);
    else { setNotice("Washer added. Dispatch will use its capacity when matching orders."); setLabel("My washer"); setBedding(false); setComforters(false); await refresh(); }
    setBusy(false);
  }

  async function toggleMachine(machine: Machine) {
    setBusy(true);
    const { error } = await supabase.from("washer_equipment").update({ active: !machine.active, updated_at: new Date().toISOString() }).eq("id", machine.id);
    if (error) setNotice(error.message); else await refresh();
    setBusy(false);
  }

  async function removeMachine(id: string) {
    if (!window.confirm("Remove this washer from your equipment list?")) return;
    setBusy(true);
    const { error } = await supabase.from("washer_equipment").delete().eq("id", id);
    if (error) setNotice(error.message); else await refresh();
    setBusy(false);
  }

  return <main className="booking-page washer-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">← My account</Link></nav>
    <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> WASHER EQUIPMENT</span><h1>Know your<br /><em>machine capacity.</em></h1><p>Add the washers you use for WashMate orders. We’ll match bedding and bulky loads only when your listed equipment can handle them.</p></section>
    <section className="dispatch-content wrap">
      <div className="dispatch-panel">
        <span className="mini-label">ADD A WASHER</span><h2>Machine details</h2>
        <form onSubmit={addMachine} className="equipment-form">
          <label className="form-field"><span>MACHINE NAME</span><input value={label} onChange={e=>setLabel(e.target.value)} required maxLength={80} placeholder="e.g. Main washer" /></label>
          <div className="equipment-grid">
            <label className="form-field"><span>CAPACITY (POUNDS)</span><input type="number" min="5" max="100" step="1" value={capacity} onChange={e=>setCapacity(e.target.value)} required /></label>
            <label className="form-field"><span>MACHINE TYPE</span><select value={machineType} onChange={e=>setMachineType(e.target.value)}><option value="home">Home washer</option><option value="commercial">Commercial washer</option></select></label>
          </div>
          <label className="equipment-check"><input type="checkbox" checked={bedding} onChange={e=>setBedding(e.target.checked)} /><span><strong>Can handle bedding</strong><small>Sheets, blankets and bulky bedding loads.</small></span></label>
          <label className="equipment-check"><input type="checkbox" checked={comforters} onChange={e=>setComforters(e.target.checked)} /><span><strong>Can handle comforters</strong><small>Only select this if the machine drum is suitable for comforters.</small></span></label>
          <button className="button button-dark" disabled={busy || !label.trim() || Number(capacity)<5 || Number(capacity)>100}>{busy ? "Saving…" : "Add washer →"}</button>
        </form>
      </div>
      <div className="dispatch-panel"><div className="dispatch-panel-heading"><div><span className="mini-label">YOUR EQUIPMENT</span><h2>Registered washers</h2></div><span className="dispatch-count">{machines.length} listed</span></div>
        {machines.length ? machines.map(m=><article className="equipment-item" key={m.id}><div><strong>{m.label} · {m.capacity_lbs} lb</strong><small>{m.machine_type === "home" ? "Home washer" : "Commercial washer"} · {m.supports_bedding ? "Bedding" : "Standard loads"} · {m.supports_comforters ? "Comforters" : "No comforter matching"}</small><small>{m.active ? "Available for matching" : "Not currently available"}</small></div><div className="equipment-actions"><button type="button" onClick={()=>void toggleMachine(m)} disabled={busy}>{m.active ? "Pause" : "Activate"}</button><button type="button" onClick={()=>void removeMachine(m.id)} disabled={busy}>Remove</button></div></article>) : <p className="dispatch-empty">Add at least one washer before orders can be matched to your account.</p>}
      </div>
      <div className="dispatch-panel"><span className="mini-label">MORE CAPACITY</span><h2>Use a WashMate partner laundromat</h2><p className="dispatch-help">If you do not have a suitable home washer, apply to use equipment at a participating laundromat. Partner access is approved by the laundromat.</p><Link className="button button-light" href="/laundromat/partner">Explore laundromat partners →</Link></div>
      {notice && <p className="dispatch-notice" role="status">{notice}</p>}
    </section>
  </main>;
}
