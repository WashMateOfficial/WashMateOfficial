"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import SupportAssistant from "../contact/SupportAssistant";

const SUPPORT_EMAIL = "washmate56@gmail.com";

export default function HelpPage() {
  const [category,setCategory] = useState("complaint");
  const [name,setName] = useState("");
  const [email,setEmail] = useState("");
  const [subject,setSubject] = useState("");
  const [orderNumber,setOrderNumber] = useState("");
  const [requestedAmount,setRequestedAmount] = useState("");
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [success,setSuccess] = useState<{ticketNumber:number;message:string}|null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setSuccess(null);
    try {
      const response = await fetch("/api/support/tickets",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({category,name,email,subject:subject || `WashMate ${category} request`,orderNumber,requestedAmount,message}),
      });
      const data = await response.json();
      if(!response.ok && data.ticketNumber) {
        setSuccess({ticketNumber:data.ticketNumber,message:data.error ?? "Your support ticket was saved for staff review."});
        setMessage("");
        return;
      }
      if(!response.ok) throw new Error(data.error ?? "We could not save your support request.");
      setSuccess({ticketNumber:data.ticketNumber,message:data.message});
      setSubject("");setOrderNumber("");setRequestedAmount("");setMessage("");
    } catch(caught) { setError(caught instanceof Error?caught.message:"Please try again or email WashMate."); }
    finally { setBusy(false); }
  }

  return <main className="contact-page">
    <nav className="nav wrap"><Link className="brand" href="/" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/">← Back to home</Link></nav>
    <section className="contact-wrap wrap">
      <div className="contact-intro">
        <span className="eyebrow"><span className="eyebrow-dot" /> WE’RE HERE TO HELP</span>
        <h1>Let’s talk.<br/><em>We’re listening.</em></h1>
        <p>Get guided help or send WashMate a support request. Your message is saved as a ticket so our team can track it.</p>
        <div className="contact-email-card"><span className="mini-label">EMAIL WASHMATE SUPPORT</span><a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a><small>Do not email passwords, one-time codes, or full payment-card details.</small></div>
        <p><Link href="/auth?mode=forgot">Locked out? Reset your password →</Link></p>
      </div>
      <div>
        <SupportAssistant/>
        <form className="contact-form" onSubmit={submit}>
          <h2>Send a support request</h2>
          <p>Complaints, billing questions, account access problems, and refund requests are recorded for staff review.</p>
          <label className="contact-field"><span>WHAT DO YOU NEED? *</span><select value={category} onChange={e=>setCategory(e.target.value)}>
            <option value="complaint">Complaint</option><option value="refund">Refund request</option><option value="account">Account access / lockout</option><option value="order">Order or pickup question</option><option value="billing">Billing or payment question</option><option value="washer">Washer or driver feedback</option><option value="general">General question</option><option value="other">Other</option>
          </select></label>
          <label className="contact-field"><span>YOUR NAME *</span><input value={name} onChange={e=>setName(e.target.value)} autoComplete="name" required maxLength={100} placeholder="Full name"/></label>
          <label className="contact-field"><span>EMAIL ADDRESS *</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" required maxLength={254} placeholder="you@example.com"/></label>
          <label className="contact-field"><span>SUBJECT *</span><input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={180} minLength={3} required placeholder="Briefly describe the issue"/></label>
          <label className="contact-field"><span>ORDER NUMBER {category==="refund"?"*":"(OPTIONAL)"}</span><input value={orderNumber} onChange={e=>setOrderNumber(e.target.value)} maxLength={40} required={category==="refund"} placeholder="e.g. 100123"/></label>
          {category==="refund"&&<label className="contact-field"><span>AMOUNT REQUESTED (USD) *</span><input type="number" min="0.01" step="0.01" max="10000" required value={requestedAmount} onChange={e=>setRequestedAmount(e.target.value)} placeholder="0.00"/></label>}
          <label className="contact-field"><span>HOW CAN WE HELP? *</span><textarea value={message} onChange={e=>setMessage(e.target.value)} required rows={6} maxLength={10000} minLength={5} placeholder="Tell us what happened and what help you need…"/></label>
          {category==="refund"&&<p className="contact-note">Refund requests are not automatic. A WashMate staff member must review and approve each request, then separately issue any approved refund.</p>}
          {error&&<p role="alert" style={{color:"#a12c25"}}>{error}</p>}
          {success&&<div role="status" className="dispatch-notice"><strong>Support ticket #{success.ticketNumber} saved.</strong><p>{success.message}</p><Link href="/account/support">View my support tickets →</Link></div>}
          <button className="button button-dark contact-submit" type="submit" disabled={busy}>{busy?"Saving request…":"Submit support request →"}</button>
          <small className="contact-note">This form saves your request in WashMate’s support system. You can also email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Never include passwords, one-time codes, or full card details.</small>
        </form>
      </div>
    </section>
    <footer className="footer"><div className="wrap footer-inner"><Link className="brand brand-footer" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link href="/book">Book a pickup</Link><span>© {new Date().getFullYear()} WashMate</span></div></footer>
  </main>;
}
