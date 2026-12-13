"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "../../../lib/supabase/client";

type StripeStatus = { connected: boolean; status: "not_started" | "onboarding" | "review" | "ready" | "restricted"; detailsSubmitted?: boolean; payoutsEnabled?: boolean; transfersEnabled?: boolean };
type QuizResult = { passed: boolean; locked?: boolean; score: number; attempts_remaining: number };

type AppState = {
  screening_status: string;
  authorization_revoked_at: string | null;
  onboarding_due_at: string | null;
  training_video_completed_at: string | null;
  training_quiz_attempts: number;
  training_quiz_passed_at: string | null;
  training_quiz_locked_until: string | null;
  contractor_paperwork_status: string;
};
const questions = [
  { id: "q1", prompt: "You receive an order containing white clothing, dark clothing, and a new brightly colored shirt. What should you do before washing?", options: [["A","Wash everything together on a normal cycle"],["B","Sort the items and separate anything that may bleed color"],["C","Wash the dark clothing with the whites first"],["D","Use extra detergent instead of sorting"]] },
  { id: "q2", prompt: "A garment's care label says it should not be tumble-dried. What should you do?", options: [["A","Use the hottest dryer setting to finish faster"],["B","Ignore the label if the garment looks durable"],["C","Follow the label and use an appropriate alternative drying method"],["D","Mix it into another customer's dryer load"]] },
  { id: "q3", prompt: "What must happen before a washer can claim available WashMate orders?", options: [["A","Submit an application only"],["B","Pass the quiz only"],["C","Complete required onboarding and receive final approval"],["D","Create an account and select a nearby order"]] },
  { id: "q4", prompt: "WashMate's standard daily workload limit is 120 pounds, and 200 pounds is the absolute ceiling, with work above 120 pounds requiring an authorized administrative exception.", options: [["true","True"],["false","False"]] },
  { id: "q5", prompt: "If a washer fails the knowledge check on the first attempt, they are permanently disqualified and cannot retry.", options: [["true","True"],["false","False"]] }
];
export default function WasherTrainingPage() {
  const db = useMemo(() => createClient(), []);
  const [app,setApp] = useState<AppState|null>(null);
  const [loading,setLoading] = useState(true);
  const [answers,setAnswers] = useState<Record<string,string>>({});
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [result,setResult] = useState<QuizResult|null>(null);
  const [stripeStatus,setStripeStatus] = useState<StripeStatus|null>(null);
  const videoUrl = process.env.NEXT_PUBLIC_WASHER_TRAINING_VIDEO_URL;
  const refresh = useCallback(async () => {
    const {data:{user}} = await db.auth.getUser();
    if(!user){window.location.assign("/auth");return;}
    const {data,error} = await db.from("washer_applications")
      .select("screening_status,authorization_revoked_at,onboarding_due_at,training_video_completed_at,training_quiz_attempts,training_quiz_passed_at,training_quiz_locked_until,contractor_paperwork_status")
      .eq("user_id",user.id).maybeSingle();
    if(error) setNotice("Unable to load your onboarding status.");
    else {
      setApp(data as AppState|null);
      if (data?.training_quiz_passed_at) {
        const statusResponse = await fetch("/api/washer/stripe-onboarding", { cache: "no-store" });
        if (statusResponse.ok) setStripeStatus(await statusResponse.json());
      }
    }
    setLoading(false);
  },[db]);
  useEffect(()=>{void refresh();},[refresh]);
  async function videoEnded(){
    setBusy(true);setNotice("");
    const {error}=await db.rpc("wm_complete_washer_training_video");
    if(error)setNotice(error.message);else{setNotice("Training video completion recorded. You may take the knowledge check.");await refresh();}
    setBusy(false);
  }
  async function submitQuiz(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(Object.keys(answers).length!==5)return;
    setBusy(true);setNotice("");setResult(null);
    const {data,error}=await db.rpc("wm_submit_washer_training_quiz",{p_answers:answers});
    if(error)setNotice(error.message);else{setResult(data);setNotice(data.passed?"You passed the WashMate knowledge check. Continue to contractor paperwork.":data.locked?"All attempts have been used. The six-month reapplication wait is now active.":`You scored ${data.score}/5. You have ${data.attempts_remaining} retry attempt(s) remaining.`);await refresh();}
    setBusy(false);
  }
  async function startStripeOnboarding(){
    setBusy(true);setNotice("");
    try {
      const response = await fetch("/api/washer/stripe-onboarding", { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.url) { setNotice(data.error ?? "Stripe onboarding is not available yet."); setBusy(false); return; }
      window.location.assign(data.url);
    } catch { setNotice("Unable to open secure Stripe onboarding. Please try again."); setBusy(false); }
  }
  async function openStripeDashboard(){
    setBusy(true);setNotice("");
    try {
      const response = await fetch("/api/washer/stripe-dashboard", { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.url) { setNotice(data.error ?? "Unable to open your Stripe dashboard."); setBusy(false); return; }
      window.location.assign(data.url);
    } catch { setNotice("Unable to open your secure Stripe dashboard. Please try again."); setBusy(false); }
  }
  async function submitPaperwork(){
    setBusy(true);setNotice("");
    const {error}=await db.rpc("wm_submit_washer_contractor_paperwork");
    if(error)setNotice(error.message);else{setNotice("Your paperwork completion has been submitted for WashMate administrative verification.");await refresh();}
    setBusy(false);
  }
  const locked=!!app?.training_quiz_locked_until && new Date(app.training_quiz_locked_until)>new Date();
  return <main className="booking-page washer-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/washers">← Application</Link></nav>
    <section className="booking-page-intro wrap"><span className="eyebrow">WASHMATE WASHER ONBOARDING</span><h1>Training &amp; <em>knowledge check.</em></h1><p>Complete the training, pass the five-question quiz, and submit your secure independent-contractor paperwork.</p></section>
    <section className="dispatch-content wrap"><div className="dispatch-panel">
      {loading?<p>Loading onboarding…</p>:!app?<p>No washer application was found. <Link href="/washers">Start an application</Link>.</p>:app.screening_status!=="clear"||app.authorization_revoked_at?<><h2>Screening review required</h2><p className="dispatch-help">Training unlocks after WashMate records a clear screening result and your authorization remains current.</p></>:<>
        <div className="dispatch-panel-heading"><div><span className="mini-label">FIVE-DAY ONBOARDING</span><h2>Your completion checklist</h2></div><span className="dispatch-count">{app.onboarding_due_at?new Date(app.onboarding_due_at).toLocaleDateString():"Starts with training"}</span></div>
        <p className="dispatch-help">The five-day completion period starts from screening clearance. You do not need to wait five days if you finish the requirements sooner.</p>
        <section className="dispatch-group"><h3>1. WashMate training video</h3>
          {app.training_video_completed_at?<p className="dispatch-workload-ok">Video completed · {new Date(app.training_video_completed_at).toLocaleString()}</p>:videoUrl?<><video controls playsInline preload="metadata" style={{width:"100%",borderRadius:14,background:"#111"}} src={videoUrl} onEnded={()=>void videoEnded()}/><p className="dispatch-help">Watch the full video. Completion is recorded when playback reaches the end.</p></>:<div className="washer-requirement"><strong>Video file not connected yet.</strong><p className="dispatch-help">The WashMate training script and storyboard are prepared, but a hosted video URL has not been configured. The app will not falsely mark a video as watched. Add the finished video at NEXT_PUBLIC_WASHER_TRAINING_VIDEO_URL to activate this step.</p></div>}
        </section>
        <section className="dispatch-group"><h3>2. Five-question knowledge check</h3>
          {app.training_quiz_passed_at?<p className="dispatch-workload-ok">Passed · {new Date(app.training_quiz_passed_at).toLocaleString()}</p>:locked?<p className="dispatch-workload-blocked">All three attempts have been used. You may reapply after {new Date(app.training_quiz_locked_until!).toLocaleDateString()}.</p>:app.training_video_completed_at?<form className="equipment-form" onSubmit={submitQuiz}>
            <p className="dispatch-help">Passing score: 4 out of 5 (80%). Attempts used: {app.training_quiz_attempts} of 3.</p>
            {questions.map((q,i)=><fieldset className="washer-requirement" key={q.id}><legend>{i+1}. {q.prompt}</legend><div style={{display:"grid",gap:10,marginTop:10}}>{q.options.map(([value,label])=><label key={value} style={{display:"flex",gap:10,alignItems:"flex-start"}}><input type="radio" name={q.id} value={value} required checked={answers[q.id]===value} onChange={()=>setAnswers(s=>({...s,[q.id]:value}))}/><span>{label}</span></label>)}</div></fieldset>)}
            <button className="button button-dark" disabled={busy||Object.keys(answers).length!==5}>{busy?"Submitting…":"Submit knowledge check →"}</button>
          </form>:<p className="dispatch-help">Complete the training video before the quiz unlocks.</p>}
        </section>
        <section className="dispatch-group"><h3>3. Stripe identity, tax &amp; payout setup</h3>
          <p className="dispatch-help">WashMate uses Stripe Connect to securely collect the identity and payout details needed to pay you. Sensitive tax and bank information is entered directly with Stripe, not stored in WashMate.</p>
          {stripeStatus?.status === "ready" ? <p className="dispatch-workload-ok">Stripe account connected and payouts enabled.</p> : <><p className="dispatch-help">{stripeStatus?.status === "review" ? "Stripe has received your information and is reviewing your account." : stripeStatus?.status === "onboarding" ? "Your Stripe setup is in progress. Continue or finish the secure form." : "Connect your secure Stripe account to provide required identity and payout information."}</p><button className="button button-dark" type="button" disabled={busy} onClick={()=>void startStripeOnboarding()}>{busy?"Opening Stripe…":stripeStatus?.connected?"Continue Stripe setup →":"Set up secure Stripe payouts →"}</button></>}
          <p className="dispatch-help">After onboarding, use your Stripe Express dashboard to manage eligible tax forms and payout details. WashMate must first enable its Connect tax-reporting settings; access to tax forms is not guaranteed until Stripe approves that feature.</p>{stripeStatus?.connected && stripeStatus.detailsSubmitted ? <button className="button button-light" type="button" disabled={busy} onClick={()=>void openStripeDashboard()}>{busy?"Opening Stripe…":"Open Stripe Express dashboard →"}</button> : null}
        </section>
        <section className="dispatch-group"><h3>4. Tax information confirmation</h3>
          <p className="dispatch-help">WashMate does not collect or store your Social Security number, W-9, or bank details in this app. Stripe identity and payout onboarding is separate from confirming tax-form collection. Once WashMate enables Stripe Connect tax reporting, use the Stripe Express dashboard to complete or confirm any tax forms Stripe makes available.</p>
          {app.contractor_paperwork_status==="verified"?<p className="dispatch-workload-ok">Tax paperwork verified by WashMate.</p>:app.contractor_paperwork_status==="submitted"?<p className="dispatch-help">Submitted for WashMate tax-information verification.</p>:stripeStatus?.status==="ready"?<button className="button button-light" type="button" disabled={busy} onClick={()=>void submitPaperwork()}>Submit tax information for WashMate review</button>:<p className="dispatch-help">Finish Stripe identity and payout setup first. This step unlocks after Stripe confirms your account is ready.</p>}
        </section>
        <section className="dispatch-group"><h3>5. Final WashMate approval</h3><p className="dispatch-help">A WashMate administrator verifies your screening, video, quiz, and contractor paperwork. Only after approval will your account be granted access to claim nearby orders.</p>{app.training_quiz_passed_at&&app.contractor_paperwork_status==="verified"?<p className="dispatch-workload-ok">Your onboarding requirements are complete and awaiting final review.</p>:null}</section>
        {result?<p className="dispatch-notice" role="status">{result.passed?"Passed":`Score: ${result.score}/5`}</p>:null}
      </>}
      {notice?<p className="dispatch-notice" role="status">{notice}</p>:null}
    </div></section>
  </main>;
}
