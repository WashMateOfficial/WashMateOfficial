"use client";
import { useCallback,useEffect,useState } from "react";
import { trackAnalyticsEvent } from "../../lib/analytics";
type Review={id:string;rating:number;review_text:string|null;status:string};
type Order={id:string;order_number:string|number;washer_name:string;review:Review|null};
export default function CustomerOrderReviews(){
 const [orders,setOrders]=useState<Order[]>([]);const [loading,setLoading]=useState(true);
 const [ratings,setRatings]=useState<Record<string,number>>({});const [texts,setTexts]=useState<Record<string,string>>({});
 const [started,setStarted]=useState<Record<string,boolean>>({});const [consents,setConsents]=useState<Record<string,boolean>>({});const [busy,setBusy]=useState<string|null>(null);
 const [notice,setNotice]=useState("");const [error,setError]=useState("");
 const refresh=useCallback(async()=>{setLoading(true);try{const r=await fetch("/api/customer/reviews",{cache:"no-store"});const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not load completed orders.");setOrders(j.orders||[]);if((j.orders||[]).length)trackAnalyticsEvent("washer_review_prompt_viewed",{eligible_order_count:j.orders.length});}catch(e){setError(e instanceof Error?e.message:"Could not load reviews.");}finally{setLoading(false);}},[]);
 useEffect(()=>{void refresh();},[refresh]);
 function chooseRating(orderId:string,value:number){setRatings(p=>({...p,[orderId]:value}));if(!started[orderId]){setStarted(p=>({...p,[orderId]:true}));trackAnalyticsEvent("washer_review_started",{rating:value});}}
 async function submit(order:Order){
  const rating=ratings[order.id];if(!rating){setError("Choose a star rating before submitting.");return;}
  setBusy(order.id);setError("");setNotice("");
  const text=(texts[order.id]||"").trim();
  trackAnalyticsEvent("washer_review_submit_attempted",{rating,review_length:text.length,verified_order:true});
  try{
   const r=await fetch("/api/customer/reviews",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderId:order.id,rating,reviewText:text,publicConsent:consents[order.id]===true})});
   const j=await r.json();if(!r.ok)throw new Error(j.error||"Review could not be submitted.");
   trackAnalyticsEvent("washer_review_submitted",{rating,review_length:text.length,moderation_status:"pending",verified_order:true});
   setNotice("Thank you. Your verified-order review was submitted and is awaiting moderation.");await refresh();
  }catch(e){trackAnalyticsEvent("washer_review_submission_failed",{});setError(e instanceof Error?e.message:"Review could not be submitted.");}
  finally{setBusy(null);}
 }
 if(loading)return <section className="account-order-windows"><span className="mini-label">WASHER FEEDBACK</span><p>Loading completed orders for review…</p></section>;
 if(!orders.length)return null;
 return <section className="account-order-windows" aria-labelledby="customer-reviews-heading">
  <span className="mini-label">VERIFIED CUSTOMER FEEDBACK</span><h2 id="customer-reviews-heading">How was your wash?</h2>
  <p>Only successfully paid, delivered orders can be reviewed. One review is allowed per order. Reviews are checked before appearing publicly.</p>
  {orders.map(order=><article className="account-order-window" key={order.id} style={{display:"grid",gap:12}}>
   <div><strong>WashMate #{order.order_number}</strong><small>Washer: {order.washer_name}</small></div>
   {order.review?<div><p style={{margin:"4px 0"}}><strong>Your rating:</strong> {"★".repeat(order.review.rating)}{"☆".repeat(5-order.review.rating)}</p><small>{order.review.status==="approved"?"Your review is published.":order.review.status==="rejected"?"This review was not approved for publication.":"Your review is awaiting moderation."}</small>{order.review.review_text&&<p>{order.review.review_text}</p>}</div>:<>
    <div role="group" aria-label={"Rate washer for order "+order.order_number} style={{display:"flex",gap:8}}>{[1,2,3,4,5].map(n=><button key={n} type="button" aria-label={n+" star"+(n===1?"":"s")} aria-pressed={ratings[order.id]===n} onClick={()=>chooseRating(order.id,n)} style={{fontSize:30,lineHeight:1,border:0,background:"transparent",color:(ratings[order.id]||0)>=n?"#d89b28":"#b8c0ba",cursor:"pointer"}}>★</button>)}</div>
    <small>Your approved star rating may be included anonymously in WashMate’s overall customer rating. Written comments are never published unless you separately opt in below.</small>
    <label className="form-field"><span>OPTIONAL WRITTEN FEEDBACK</span><textarea rows={3} maxLength={2000} value={texts[order.id]||""} onChange={e=>setTexts(p=>({...p,[order.id]:e.target.value}))} placeholder="What went well? What could be improved?" /></label>
    {texts[order.id]?.trim()&&<label style={{display:"flex",gap:10,alignItems:"flex-start",fontSize:13,color:"#69756d"}}><input type="checkbox" checked={consents[order.id]===true} onChange={e=>setConsents(p=>({...p,[order.id]:e.target.checked}))} /><span>I agree WashMate may publish my written review after moderation. My name and order details will not be shown.</span></label>}
    <button className="button button-dark" type="button" disabled={busy===order.id||!ratings[order.id]} onClick={()=>void submit(order)}>{busy===order.id?"Submitting…":"Submit verified review"}</button>
   </>}
  </article>)}
  {notice&&<p className="dispatch-notice" role="status">{notice}</p>}{error&&<p className="dispatch-notice" role="alert">{error}</p>}
 </section>;
}