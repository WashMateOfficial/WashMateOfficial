"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import posthog from "posthog-js";
type Feed={reviews:{id:string;rating:number;review_text:string;month:string}[];review_count:number;average_rating:number|null};
declare global{interface Window{gtag?:(...args:unknown[])=>void}}
function track(name:string,props:Record<string,string|number>={}){const event="washer_reviews_"+name;window.gtag?.("event",event,props);if(posthog.__loaded)posthog.capture(event,props);}
export default function ReviewsPage(){
 const [feed,setFeed]=useState<Feed>({reviews:[],review_count:0,average_rating:null});const [loading,setLoading]=useState(true);
 useEffect(()=>{let active=true;fetch("/api/reviews",{cache:"no-store"}).then(async r=>{const j=await r.json();if(!r.ok)throw new Error(j.error||"Unavailable");if(active){setFeed(j);track("page_viewed",{approved_review_count:j.review_count,average_rating:j.average_rating??0});}}).catch(()=>{}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[]);
 function book(){track("booking_cta_clicked",{source:"customer_reviews_page"});}
 return <main className="booking-page"><nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
 <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> VERIFIED CUSTOMER FEEDBACK</span><h1>Real orders.<br /><em>Real experiences.</em></h1><p>Customer feedback comes from successfully paid WashMate orders marked delivered. Reviews are checked before publication.</p>
 <div style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap",marginTop:24}}><div><strong style={{fontSize:36}}>{feed.average_rating===null?"—":feed.average_rating.toFixed(1)+" / 5"}</strong><div aria-label="Average customer rating">{feed.average_rating===null?"No ratings yet":"★".repeat(Math.round(feed.average_rating))+"☆".repeat(5-Math.round(feed.average_rating))}</div></div><div><strong>{feed.review_count}</strong><p style={{margin:0}}>approved customer ratings</p></div></div>
 </section>
 <section className="dispatch-content wrap" style={{maxWidth:980}}>{loading?<p className="dispatch-empty">Loading customer stories…</p>:feed.reviews.length===0?<div className="dispatch-panel"><h2>Customer stories are coming soon.</h2><p>After your WashMate order is delivered, you can leave a verified review from your account.</p></div>:<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(260px,1fr))",gap:16}}>{feed.reviews.map(r=><article key={r.id} className="dispatch-panel"><div style={{fontSize:22,color:"#c18a23"}} aria-label={r.rating+" out of 5 stars"}>{"★".repeat(r.rating)}{"☆".repeat(5-r.rating)}</div><p style={{whiteSpace:"pre-wrap"}}>{r.review_text}</p><small>Verified WashMate customer · {r.month}</small></article>)}</div>}
 <div className="dispatch-panel" style={{marginTop:24}}><h2>Ready for laundry day to feel lighter?</h2><p>Book a pickup and delivery order through WashMate.</p><Link className="button button-dark" href="/book" onClick={book}>Start a booking →</Link></div>
 </section></main>;
}