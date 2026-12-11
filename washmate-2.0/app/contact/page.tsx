"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";

const SUPPORT_EMAIL = "washmate56@gmail.com";

export default function ContactPage() {
  const [topic, setTopic] = useState("Complaint");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [message, setMessage] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const subject = `WashMate ${topic.toLowerCase()} - ${name.trim()}`;
    const body = [
      `Name: ${name.trim()}`,
      `Reply email: ${email.trim()}`,
      `Topic: ${topic}`,
      `Order number (if applicable): ${orderNumber.trim() || "Not provided"}`,
      "",
      "Message:",
      message.trim(),
    ].join("\n");
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return (
    <main className="contact-page">
      <nav className="nav wrap">
        <Link className="brand" href="/" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/">← Back to home</Link>
      </nav>
      <section className="contact-wrap wrap">
        <div className="contact-intro">
          <span className="eyebrow"><span className="eyebrow-dot" /> WE’RE HERE TO HELP</span>
          <h1>Let’s talk.<br /><em>We’re listening.</em></h1>
          <p>Questions, feedback, or something that didn’t go as expected? Send our team a message and we’ll be glad to hear from you.</p>
          <div className="contact-email-card">
            <span className="mini-label">EMAIL WASHMATE SUPPORT</span>
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            <small>You can also email us directly from your preferred email app.</small>
          </div>
        </div>
        <form className="contact-form" onSubmit={handleSubmit}>
          <h2>Contact & complaints</h2>
          <p>Fill this out and your email app will open with the details addressed to WashMate.</p>
          <label className="contact-field"><span>WHAT IS THIS ABOUT? *</span>
            <select value={topic} onChange={(event) => setTopic(event.target.value)}>
              <option>Complaint</option>
              <option>Order question</option>
              <option>Billing or payment question</option>
              <option>Washer or driver feedback</option>
              <option>General question</option>
              <option>Other feedback</option>
            </select>
          </label>
          <label className="contact-field"><span>YOUR NAME *</span><input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required maxLength={100} placeholder="Full name" /></label>
          <label className="contact-field"><span>EMAIL ADDRESS *</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={254} placeholder="you@example.com" /></label>
          <label className="contact-field"><span>ORDER NUMBER (OPTIONAL)</span><input value={orderNumber} onChange={(event) => setOrderNumber(event.target.value)} maxLength={80} placeholder="If this relates to an order" /></label>
          <label className="contact-field"><span>HOW CAN WE HELP? *</span><textarea value={message} onChange={(event) => setMessage(event.target.value)} required rows={6} maxLength={5000} placeholder="Tell us what happened or how we can help…" /></label>
          <button className="button button-dark contact-submit" type="submit">Open email to send message <span>→</span></button>
          <small className="contact-note">This form opens your device’s default email app; it does not send or store a message on this website. If no email app opens, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> directly. Please don’t include passwords or full payment-card details.</small>
        </form>
      </section>
      <footer className="footer"><div className="wrap footer-inner"><Link className="brand brand-footer" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link href="/book">Book a pickup</Link><span>© {new Date().getFullYear()} WashMate</span></div></footer>
    </main>
  );
}
