"use client";
import { useCallback,useEffect,useMemo,useState, type FormEvent } from "react";
type Order={id:string;order_number:string|number;status:string;customer_id:string;provider_id:string;customer_name:string;washer_name:string};
type Complaint={id:string;order_id:string;category:string;description:string;status:string;admin_notes:string|null;point_deduction:number;customer_name:string;washer_name:string;created_at:string};
type Data={complaints:Complaint[];orders:Order[];washer_points:{provider_id:string;washer_name:string;net_points:number}[]};
const categories=[["late_pickup","Late pickup"],["late_delivery","Late delivery"],["missing_items","Missing items"],["damaged_items","Damaged items"],["cleanliness","Laundry cleanliness"],["quality_of_service","Service quality"],["communication","Communication"],["pricing_or_payment","Pricing or payment"],["other","Other"]];
export default function CustomerComplaintsDashboard(){
 const [data,setData]=useState<Data>({complaints:[],orders:[],washer_points:[]});
 const [loading,setLoading]=useState(true);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [message,setMessage]=useState("");
 const [orderId,setOrderId]=useState("");const [category,setCategory]=useState("quality_of_service");const [description,setDescription]=useState("");
 const [notes,setNotes]=useState<Record<string,string>>({});const [deductions,setDeductions]=useState<Record<string,string>>({});
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{const r=await fetch("/api/admin/complaints",{cache:"no-store"});const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not load complaints.");setData(j);}catch(e){setError(e instanceof Error?e.message:"Could not load complaints.");}finally{setLoading(false);}},[]);
 useEffect(()=>{void refresh();},[refresh]);
 const selected=useMemo(()=>data.orders.find(o=>o.id===orderId),[data.orders,orderId]);
 async function createComplaint(e:FormEvent){e.preventDefault();setBusy(true);setError("");setMessage("");try{const r=await fetch("/api/admin/complaints",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderId,category,description})});const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not record complaint.");setDescription("");setOrderId("");setMessage("Complaint recorded against the assigned washer. No points were deducted.");await refresh();}catch(e){setError(e instanceof Error?e.message:"Could not record complaint.");}finally{setBusy(false);}}
 async function review(c:Complaint,status:"in_review"|"upheld"|"dismissed"){setBusy(true);setError("");setMessage("");try{const deduction=status==="upheld"?Number(deductions[c.id]||0):0;const r=await fetch("/api/admin/complaints",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({complaintId:c.id,status,pointDeduction:deduction,adminNotes:notes[c.id]||""})});const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not save review.");setMessage(status==="upheld"?(deduction+" point(s) deducted and written to the audit ledger.") : status==="dismissed"?"Complaint dismissed. No points deducted.":"Complaint moved to review.");await refresh();}catch(e){setError(e instanceof Error?e.message:"Could not save review.");}finally{setBusy(false);}}
 return <section className="dispatch-content wrap" style={{maxWidth:1100}}><div className="dispatch-panel">
  <div className="dispatch-panel-heading"><div><span className="mini-label">WASHMATE OPERATIONS</span><h2>Customer complaints & washer points</h2></div><button className="button button-light" type="button" onClick={()=>void refresh()} disabled={loading}>Refresh</button></div>
  <p className="dispatch-help">Every complaint is tied to an order and its assigned washer. Logging a complaint does not change points. An administrator must review and explicitly uphold it before a deduction is written to the point ledger.</p>
  <h3>Record a customer complaint</h3>
  <form onSubmit={createComplaint} style={{display:"grid",gap:12}}>
   <label className="form-field"><span>ASSIGNED ORDER · CUSTOMER · WASHER</span><select required value={orderId} onChange={e=>setOrderId(e.target.value)}><option value="">Choose an assigned order</option>{data.orders.map(o=><option key={o.id} value={o.id}>Order #{o.order_number} · {o.customer_name} · Washer: {o.washer_name} · {o.status}</option>)}</select></label>
   {selected&&<p className="dispatch-help">Complaint will be assigned to {selected.washer_name} for customer {selected.customer_name}, order #{selected.order_number}.</p>}
   <label className="form-field"><span>COMPLAINT CATEGORY</span><select value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   <label className="form-field"><span>COMPLAINT DETAILS / CUSTOMER STATEMENT</span><textarea required minLength={10} maxLength={4000} rows={4} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Record the customer's report, relevant facts, and evidence provided." /></label>
   <button className="button button-dark" type="submit" disabled={busy||!orderId||description.trim().length<10}>{busy?"Saving…":"Log complaint against assigned washer"}</button>
  </form>
  <hr style={{margin:"24px 0",border:0,borderTop:"1px solid #e5ebe5"}} />
  <h3>Washer point summary</h3><p className="dispatch-help">Net point changes from upheld complaints only. This is a deduction ledger, not an assumed starting score.</p>
  {data.washer_points.length===0?<p className="dispatch-empty">No complaint point deductions recorded.</p>:<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:10}}>{data.washer_points.map(w=><div key={w.provider_id} style={{border:"1px solid #e5ebe5",borderRadius:10,padding:14}}><strong>{w.washer_name}</strong><div style={{fontSize:24,fontWeight:750}}>{w.net_points}</div><small>Net complaint points</small></div>)}</div>}
  <hr style={{margin:"24px 0",border:0,borderTop:"1px solid #e5ebe5"}} /><h3>Complaint review queue</h3>
  {loading?<p className="dispatch-empty">Loading complaints…</p>:data.complaints.length===0?<p className="dispatch-empty">No customer complaints recorded.</p>:data.complaints.map(c=><article key={c.id} style={{borderTop:"1px solid #e5ebe5",padding:"18px 0",display:"grid",gap:10}}>
   <div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><div><strong>{c.category.replaceAll("_"," ")}</strong><p style={{margin:"4px 0",color:"#637168"}}>Order {data.orders.find(o=>o.id===c.order_id)?.order_number??c.order_id.slice(0,8)} · Customer: {c.customer_name} · Assigned washer: {c.washer_name}</p></div><strong>{c.status.replaceAll("_"," ")}</strong></div>
   <p style={{margin:0,whiteSpace:"pre-wrap"}}>{c.description}</p><small>Logged {new Date(c.created_at).toLocaleString()} · {c.point_deduction?c.point_deduction+" point(s) deducted":"No points deducted"}</small>
   {c.status!=="upheld"&&c.status!=="dismissed"&&<div style={{display:"grid",gap:10}}>
    <label className="form-field"><span>ADMIN REVIEW NOTES</span><textarea rows={2} value={notes[c.id]??c.admin_notes??""} onChange={e=>setNotes(p=>({...p,[c.id]:e.target.value}))} placeholder="Document investigation and decision rationale." /></label>
    <label className="form-field"><span>POINTS TO DEDUCT IF UPHELD (0–10)</span><input type="number" min="0" max="10" step="1" value={deductions[c.id]??"0"} onChange={e=>setDeductions(p=>({...p,[c.id]:e.target.value}))} /></label>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="button button-light" type="button" disabled={busy} onClick={()=>void review(c,"in_review")}>Mark in review</button><button className="button button-dark" type="button" disabled={busy} onClick={()=>void review(c,"upheld")}>Uphold & apply points</button><button className="button button-light" type="button" disabled={busy} onClick={()=>void review(c,"dismissed")}>Dismiss · no deduction</button></div>
   </div>}
   {c.admin_notes&&<p className="dispatch-help"><strong>Admin notes:</strong> {c.admin_notes}</p>}
  </article>)}
 </div>{message&&<p className="dispatch-notice" role="status">{message}</p>}{error&&<p className="dispatch-notice" role="alert">{error}</p>}</section>;
}