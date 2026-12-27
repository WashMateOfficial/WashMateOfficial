"use client";
import {useCallback,useEffect,useState} from "react";
type Review={id:string;order_id:string;rating:number;review_text:string|null;public_consent:boolean;status:string;admin_notes:string|null;created_at:string;customer_name:string;washer_name:string};
type Washer={provider_id:string;washer_name:string;completed_orders:number;approved_reviews:number;average_rating:number|null;achievements:string[];achievement_points:number;complaint_point_adjustments:number;net_points:number};
type Data={reviews:Review[];washers:Washer[]};
export default function AdminReviewsDashboard(){
 const [data,setData]=useState<Data>({reviews:[],washers:[]});const [loading,setLoading]=useState(true);const [busy,setBusy]=useState(false);
 const [notes,setNotes]=useState<Record<string,string>>({});const [notice,setNotice]=useState("");const [error,setError]=useState("");
 const refresh=useCallback(async()=>{setLoading(true);try{const r=await fetch("/api/admin/reviews",{cache:"no-store"});const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not load washer reviews.");setData(j);}catch(e){setError(e instanceof Error?e.message:"Could not load washer reviews.");}finally{setLoading(false);}},[]);
 useEffect(()=>{void refresh();},[refresh]);
 async function moderate(reviewId:string,status:"approved"|"rejected"){
  setBusy(true);setError("");setNotice("");
  try{const r=await fetch("/api/admin/reviews",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({reviewId,status,adminNotes:notes[reviewId]||""})});const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not moderate review.");setNotice(status==="approved"?"Review approved for publication.":"Review rejected and hidden.");await refresh();}
  catch(e){setError(e instanceof Error?e.message:"Could not moderate review.");}finally{setBusy(false);}
 }
 return <section className="dispatch-content wrap" style={{maxWidth:1100}}><div className="dispatch-panel">
  <div className="dispatch-panel-heading"><div><span className="mini-label">WASHMATE OPERATIONS</span><h2>Washer reviews & achievements</h2></div><button className="button button-light" type="button" onClick={()=>void refresh()} disabled={loading}>Refresh</button></div>
  <p className="dispatch-help">Reviews are limited to verified paid and delivered orders. Only approved reviews count toward public ratings and achievements. Achievement thresholds are calculated from completed orders and approved reviews.</p>
  <h3>Washer performance</h3>
  {loading?<p className="dispatch-empty">Loading washer performance…</p>:data.washers.length===0?<p className="dispatch-empty">No completed washer orders yet.</p>:data.washers.map(w=><article key={w.provider_id} style={{borderTop:"1px solid #e5ebe5",padding:"16px 0",display:"grid",gap:8}}>
   <div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><strong>{w.washer_name}</strong><strong>{w.average_rating===null?"No approved rating":w.average_rating.toFixed(1)+" / 5 ★"}</strong></div>
   <small>{w.completed_orders} delivered orders · {w.approved_reviews} approved reviews · {w.achievement_points} achievement points · {w.complaint_point_adjustments} complaint adjustments · {w.net_points} net points</small>
   <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{w.achievements.length?w.achievements.map(a=><span key={a} style={{border:"1px solid #d9e4dc",background:"#f4f8f4",borderRadius:99,padding:"5px 10px",fontSize:12}}>{a}</span>):<small>Achievements unlock as verified performance milestones are reached.</small>}</div>
  </article>)}
  <hr style={{margin:"24px 0",border:0,borderTop:"1px solid #e5ebe5"}}/><h3>Review moderation queue</h3>
  {data.reviews.filter(r=>r.status==="pending").length===0?<p className="dispatch-empty">No reviews awaiting moderation.</p>:data.reviews.filter(r=>r.status==="pending").map(r=><article key={r.id} style={{borderTop:"1px solid #e5ebe5",padding:"18px 0",display:"grid",gap:10}}>
   <div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><div><strong>{r.washer_name}</strong><p style={{margin:"4px 0",color:"#637168"}}>Customer: {r.customer_name} · Order {r.order_id.slice(0,8)}</p></div><strong>{"★".repeat(r.rating)}{"☆".repeat(5-r.rating)}</strong></div>
   <p style={{margin:0,whiteSpace:"pre-wrap"}}>{r.review_text||"Star rating only; no written comment."}</p><small>Submitted {new Date(r.created_at).toLocaleString()} · Public text consent: {r.public_consent?"Yes":"No (rating only)"}</small>
   <label className="form-field"><span>ADMIN MODERATION NOTES</span><textarea rows={2} value={notes[r.id]??r.admin_notes??""} onChange={e=>setNotes(p=>({...p,[r.id]:e.target.value}))} placeholder="Optional moderation note." /></label>
   <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="button button-dark" type="button" disabled={busy} onClick={()=>void moderate(r.id,"approved")}>Approve review</button><button className="button button-light" type="button" disabled={busy} onClick={()=>void moderate(r.id,"rejected")}>Reject review</button></div>
  </article>)}
 </div>{notice&&<p className="dispatch-notice" role="status">{notice}</p>}{error&&<p className="dispatch-notice" role="alert">{error}</p>}</section>;
}