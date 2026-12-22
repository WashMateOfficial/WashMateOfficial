"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "../../../lib/supabase/client";

type Partner = { id: string; business_name: string; address: Record<string,string>; status: string };
type Machine = { id: string; label: string; capacity_lbs: number; supports_bedding: boolean; supports_comforters: boolean; active: boolean };
type Access = { id: string; provider_id: string; status: string; profiles?: { full_name: string | null } };

export default function LaundromatPartnerPage() {
  const supabase = useMemo(() => createClient(), []);
  const [userId,setUserId] = useState<string|null>(null);
  const [partner,setPartner] = useState<Partner|null>(null);
  const [partners,setPartners] = useState<Partner[]>([]);
  const [machines,setMachines] = useState<Machine[]>([]);
  const [access,setAccess] = useState<Access[]>([]);
  const [name,setName] = useState(""); const [contact,setContact] = useState("");
  const [email,setEmail] = useState(""); const [phone,setPhone] = useState("");

  const [machineLabel,setMachineLabel] = useState("Commercial washer");
  const [capacity,setCapacity] = useState("40");
  const [bedding,setBedding] = useState(false); const [comforters,setComforters] = useState(false);
  const [busy,setBusy] = useState(false); const [notice,setNotice] = useState("");

  const refresh = useCallback(async () => {
    const {data:{user}} = await supabase.auth.getUser();
    if(!user){window.location.assign("/auth");return;}
    setUserId(user.id);
    const [own,listed] = await Promise.all([
      supabase.rpc("my_laundromat_partner"),
      supabase.from("laundromat_partners").select("id,business_name,address,status").eq("status","approved").order("business_name")
    ]);
    if(own.error) setNotice(own.error.message); else if(own.data) setPartner(own.data as Partner);
    if(listed.error) setNotice(listed.error.message); else setPartners((listed.data??[]) as Partner[]);
    if(own.data?.status === "approved") {
      const [machineRows,requests] = await Promise.all([
        supabase.from("laundromat_equipment").select("*").eq("partner_id",own.data.id).order("created_at"),
        supabase.from("washer_laundromat_access").select("id,provider_id,status").eq("partner_id",own.data.id).order("requested_at",{ascending:false})
      ]);
      setMachines((machineRows.data??[]) as Machine[]);
      setAccess((requests.data??[]) as Access[]);
    }
  }, [supabase]);
  useEffect(()=>{void refresh();},[refresh]);

  async function submitApplication(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(!userId)return; setBusy(true);setNotice("");
    const formData = new FormData(event.currentTarget);
    const {error}=await supabase.from("laundromat_partners").insert({
      owner_user_id:userId,business_name:name.trim(),contact_name:contact.trim(),contact_email:email.trim(),contact_phone:phone.trim(),
      address:{
        address_line1:String(formData.get("street") ?? "").trim(),
        city:String(formData.get("city") ?? "").trim(),
        state:String(formData.get("state") ?? "").trim(),
        postal_code:String(formData.get("zip") ?? "").trim(),
        address_source:"manual",
      },status:"pending"
    });
    if(error)setNotice(error.message);else{setNotice("Application submitted. WashMate will review the business before listing it as a partner.");await refresh();}
    setBusy(false);
  }

  async function requestAccess(partnerId:string) {
    if(!userId)return;setBusy(true);setNotice("");
    const {error}=await supabase.from("washer_laundromat_access").insert({provider_id:userId,partner_id:partnerId,status:"requested"});
    if(error)setNotice(error.message);else setNotice("Access request sent to the laundromat.");
    setBusy(false);
  }

  async function addMachine(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!partner)return;setBusy(true);setNotice("");
    const {error}=await supabase.from("laundromat_equipment").insert({partner_id:partner.id,label:machineLabel.trim(),capacity_lbs:Number(capacity),supports_bedding:bedding,supports_comforters:comforters,active:true});
    if(error)setNotice(error.message);else{setNotice("Machine added to your partner listing.");await refresh();}
    setBusy(false);
  }

  async function reviewAccess(id:string,status:"approved"|"rejected"|"revoked") {
    setBusy(true);const {error}=await supabase.from("washer_laundromat_access").update({status,reviewed_at:new Date().toISOString(),reviewed_by:userId}).eq("id",id);
    if(error)setNotice(error.message);else await refresh();setBusy(false);
  }

  return <main className="booking-page washer-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">← My account</Link></nav>
    <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE LAUNDROMAT NETWORK</span><h1>Local laundromats.<br /><em>Stronger together.</em></h1><p>Partner with WashMate to make your commercial machines available to approved washers and help serve more local customers.</p></section>
    <section className="dispatch-content wrap">
      {!partner ? <div className="dispatch-panel"><span className="mini-label">LAUNDROMAT PARTNER APPLICATION</span><h2>Tell us about your business</h2><p className="dispatch-help">Applications are reviewed before a laundromat appears in the partner directory. Approval and access terms are handled separately.</p>
        <form className="equipment-form" onSubmit={submitApplication}>
          <label className="form-field"><span>BUSINESS NAME</span><input value={name} onChange={e=>setName(e.target.value)} required /></label>
          <div className="equipment-grid"><label className="form-field"><span>CONTACT NAME</span><input value={contact} onChange={e=>setContact(e.target.value)} required /></label><label className="form-field"><span>CONTACT EMAIL</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></label></div>
          <label className="form-field"><span>CONTACT PHONE</span><input value={phone} onChange={e=>setPhone(e.target.value)} required /></label>
          <label className="form-field"><span>BUSINESS STREET ADDRESS *</span><input name="street" autoComplete="street-address" required /></label><div className="equipment-grid"><label className="form-field"><span>CITY *</span><input name="city" autoComplete="address-level2" required /></label><label className="form-field"><span>STATE *</span><select name="state" autoComplete="address-level1" defaultValue="" required><option value="" disabled>Select state</option><option value="MO">Missouri</option><option value="KS">Kansas</option></select></label><label className="form-field"><span>ZIP CODE *</span><input name="zip" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}" maxLength={5} required /></label></div>
          <button className="button button-dark" disabled={busy}>{busy?"Submitting…":"Submit partner application →"}</button>
        </form>
      </div> : <div className="dispatch-panel"><span className="mini-label">YOUR PARTNER STATUS</span><h2>{partner.business_name}</h2><p className="dispatch-help">Application status: <strong>{partner.status.replaceAll("_"," ")}</strong></p>
        {partner.status==="approved" ? <>
          <form className="equipment-form" onSubmit={addMachine}><h3>List a commercial washer</h3><label className="form-field"><span>MACHINE LABEL</span><input value={machineLabel} onChange={e=>setMachineLabel(e.target.value)} required /></label><label className="form-field"><span>CAPACITY (POUNDS)</span><input type="number" min="5" max="200" value={capacity} onChange={e=>setCapacity(e.target.value)} required /></label>
            <label className="equipment-check"><input type="checkbox" checked={bedding} onChange={e=>setBedding(e.target.checked)}/><span><strong>Supports bedding</strong></span></label><label className="equipment-check"><input type="checkbox" checked={comforters} onChange={e=>setComforters(e.target.checked)}/><span><strong>Supports comforters</strong></span></label><button className="button button-dark" disabled={busy}>Add machine →</button></form>
          <h3 className="partner-section-title">Listed machines</h3>{machines.map(m=><p className="partner-machine" key={m.id}>{m.label} · {m.capacity_lbs} lb {m.supports_bedding?"· bedding":""} {m.supports_comforters?"· comforters":""}</p>)}
          <h3 className="partner-section-title">Washer access requests</h3>{access.length?access.map(a=><article className="equipment-item" key={a.id}><div><strong>Washer request</strong><small>Status: {a.status}</small></div>{a.status==="requested"&&<div className="equipment-actions"><button onClick={()=>void reviewAccess(a.id,"approved")} disabled={busy}>Approve</button><button onClick={()=>void reviewAccess(a.id,"rejected")} disabled={busy}>Decline</button></div>}</article>):<p className="dispatch-empty">No washer access requests yet.</p>}
        </> : <p className="dispatch-empty">Your laundromat is not listed until WashMate approves the application.</p>}
      </div>}
      <div className="dispatch-panel"><span className="mini-label">APPROVED PARTNERS</span><h2>Find a participating laundromat</h2>{partners.length?partners.map(p=><article className="equipment-item" key={p.id}><div><strong>{p.business_name}</strong><small>{[p.address?.address_line1,p.address?.city,p.address?.state,p.address?.postal_code].filter(Boolean).join(", ")}</small></div>{p.id!==partner?.id&&<button className="button button-light" disabled={busy} onClick={()=>void requestAccess(p.id)}>Request access</button>}</article>):<p className="dispatch-empty">No approved partner laundromats are listed yet. You can still submit an application for your business.</p>}</div>
      {notice&&<p className="dispatch-notice" role="status">{notice}</p>}
    </section>
  </main>;
}
