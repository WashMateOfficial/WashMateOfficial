"use client";
import {useCallback,useEffect,useState} from "react";
type Performance={completed_orders:number;approved_reviews:number;average_rating:number|null;achievements:string[];achievement_points:number;complaint_point_adjustments:number;net_points:number};
export default function WasherPerformanceCard(){
 const [data,setData]=useState<Performance|null>(null);const [error,setError]=useState("");
 const refresh=useCallback(async()=>{try{const r=await fetch("/api/washer/performance",{cache:"no-store"});const j=await r.json();if(!r.ok)throw new Error(j.error||"Unavailable");setData(j);}catch(e){setError(e instanceof Error?e.message:"Performance summary unavailable.");}},[]);
 useEffect(()=>{void refresh();},[refresh]);
 if(error)return <p className="dispatch-help">{error}</p>;
 if(!data)return <p className="dispatch-help">Loading your service achievements…</p>;
 return <section className="dispatch-panel" style={{marginBottom:20}}>
  <div className="dispatch-panel-heading"><div><span className="mini-label">YOUR WASHMATE PERFORMANCE</span><h2>Service achievements</h2></div><span className="dispatch-count">{data.completed_orders} completed</span></div>
  <div style={{display:"flex",gap:24,flexWrap:"wrap",margin:"14px 0"}}><div><strong style={{fontSize:26}}>{data.average_rating===null?"—":data.average_rating.toFixed(1)+" / 5 ★"}</strong><small style={{display:"block"}}>{data.approved_reviews} approved customer reviews</small></div><div><strong style={{fontSize:26}}>{data.achievement_points}</strong><small style={{display:"block"}}>Achievement points earned</small></div><div><strong style={{fontSize:26}}>{data.complaint_point_adjustments}</strong><small style={{display:"block"}}>Complaint point adjustments</small></div><div><strong style={{fontSize:26}}>{data.net_points}</strong><small style={{display:"block"}}>Net washer points</small></div></div>
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{data.achievements.length?data.achievements.map(x=><span key={x} style={{border:"1px solid #d9e4dc",background:"#f4f8f4",borderRadius:99,padding:"6px 11px",fontSize:12}}>{x}</span>):<p className="dispatch-help">Complete orders and earn strong verified customer reviews to unlock achievements.</p>}</div>
 </section>;
}