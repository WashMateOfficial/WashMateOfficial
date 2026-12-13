"use client";

import { useMemo, useState } from "react";
import { trackAnalyticsEvent } from "../lib/analytics";

const services = [
  { id: "wash-fold", name: "Wash & Fold", detail: "Everyday laundry, washed, dried, and neatly folded.", price: "Quote before booking", icon: "✳" },
  { id: "bulky", name: "Bedding & Bulky", detail: "Freshen up comforters, blankets, and larger items.", price: "Custom quote", icon: "⌂" },
  { id: "special", name: "Special Care", detail: "Extra attention for the pieces that need it.", price: "Custom quote", icon: "♡" },
];

export default function Home() {
  const [selected, setSelected] = useState("wash-fold");
  const [zip, setZip] = useState("");
    const selectedService = useMemo(() => services.find((service) => service.id === selected)!, [selected]);

  return (
    <main>
      <nav className="nav wrap">
        <a className="brand" href="#" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></a>
        <div className="nav-links"><a href="#how">How it works</a><a href="#services">Services</a><a href="#providers">For providers</a><a href="/auth">Sign in</a></div>
        <a className="nav-cta" href="/book">Get started <span>↗</span></a>
      </nav>

      <section className="hero wrap">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-dot" /> LAUNDRY DAY, MADE LIGHTER</div>
          <h1>More living.<br /><em>Less laundry.</em></h1>
          <p className="hero-lede">Create an account from anywhere in the U.S. When local washer coverage is active, you can book pickup and delivery in your area.</p>
          <div className="hero-actions"><a className="button button-dark" href="/auth?mode=signup&next=%2Fbook">Create customer account <span>→</span></a><a className="text-link" href="/auth">Already have an account? Sign in</a></div>
          <div className="trust-row"><span className="avatar-stack"><i>J</i><i>M</i><i>A</i></span><span>Making laundry day feel lighter, one load at a time.</span></div>
        </div>
        <div className="hero-art" aria-label="Illustration of a fresh laundry basket">
          <div className="sun-shape" />
          <div className="spark spark-one">✳</div><div className="spark spark-two">✦</div>
          <div className="towel towel-back" /><div className="towel towel-mid" /><div className="towel towel-front" />
          <div className="basket"><div className="basket-rim" /><div className="basket-body"><span /><span /><span /><span /><span /><span /><span /></div></div>
          <div className="art-note"><span>✦</span><div><strong>Fresh start</strong><small>Right at your doorstep</small></div></div>
        </div>
      </section>

      <section className="section wrap" id="get-started">
        <div className="section-heading"><div><span className="mini-label">GET STARTED WITH WASHMATE</span><h2>How would you like<br /><em>to use WashMate?</em></h2></div><p>Create a WashMate account anywhere in the U.S. Actual pickup and delivery bookings open market by market as local washer coverage becomes available.</p></div>
        <div className="service-grid">
          <a className="service-card" href="/auth?mode=signup&next=%2Fbook" style={{ textDecoration: "none" }}>
            <span className="service-icon">⌂</span><span className="service-title">I&apos;m a Customer</span><span className="service-detail">Create your account first, then book laundry pickup, choose a time, and track your orders.</span><span className="service-bottom"><strong>Customer sign up</strong><span className="circle-arrow">↗</span></span>
          </a>
          <a className="service-card" href="/auth?mode=signup&next=%2Fwashers" style={{ textDecoration: "none" }}>
            <span className="service-icon">✳</span><span className="service-title">I&apos;m a Washer</span><span className="service-detail">Create a secure login, submit your washer application, and complete review and screening before approval.</span><span className="service-bottom"><strong>Washer application</strong><span className="circle-arrow">↗</span></span>
          </a>
        </div>
        <p className="selection-note"><span className="selection-check">✓</span><span>Washer sign-up does not automatically grant provider access. Every washer application is reviewed separately.</span></p>
      </section>

      <section className="booking-strip" id="book">
        <div className="wrap booking-inner">
          <div><span className="mini-label">LET’S GET STARTED</span><h2>What can we take off your list?</h2></div>
          <form className="booking-controls" action="/auth" method="get" onSubmit={() => trackAnalyticsEvent("service_area_check_started", { source: "homepage" })}>
            <input type="hidden" name="mode" value="signup" />
            <input type="hidden" name="next" value={`/book?zip=${zip}`} />
            <label className="zip-field"><span>YOUR ZIP CODE</span><input name="zip" inputMode="numeric" autoComplete="postal-code" pattern="[0-9]{5}" maxLength={5} required placeholder="Enter 5-digit ZIP" value={zip} onChange={(event) => setZip(event.target.value.replace(/\D/g, "").slice(0, 5))} /></label>
            <button className="button button-light" type="submit" disabled={zip.length !== 5}>Find my service <span>→</span></button>
          </form>
          <p className="booking-note">{zip.length === 5 ? "ZIP entered. Continue to create your account; we’ll confirm booking availability for your area." : "Create your account from anywhere in the U.S. Booking opens when local washer coverage is active."}</p>
        </div>
      </section>

      <section className="section wrap" id="services">
        <div className="section-heading"><div><span className="mini-label">A FRESH TAKE ON THE EVERYDAY</span><h2>Laundry care that<br /><em>fits your life.</em></h2></div><p>Choose what you need. We’ll help connect you with a local laundry pro who can take it from here.</p></div>
        <div className="service-grid">
          {services.map((service) => <button className={selected === service.id ? "service-card selected" : "service-card"} key={service.id} onClick={() => { setSelected(service.id); trackAnalyticsEvent("service_interest_selected", { service_type: service.id }); }}><span className="service-icon">{service.icon}</span><span className="service-title">{service.name}</span><span className="service-detail">{service.detail}</span><span className="service-bottom"><strong>{service.price}</strong><span className="circle-arrow">↗</span></span></button>)}
        </div>
        <div className="selection-note"><span className="selection-check">✓</span><span><strong>{selectedService.name}</strong> selected. Final services, availability, and pricing will be confirmed before launch.</span></div><a className="button button-dark service-continue" href={`/book?service=${selected}`}>Continue with {selectedService.name} <span>→</span></a>
      </section>

      <section className="how-section" id="how"><div className="wrap how-inner"><div><span className="mini-label">SIMPLE AS 1, 2, 3</span><h2>Time back in<br /><em>your hands.</em></h2></div><div className="steps"><article><b>01</b><div><h3>Tell us what you need</h3><p>Choose your laundry service and preferred pickup window.</p></div></article><article><b>02</b><div><h3>Your local pro takes it from here</h3><p>We connect your order with an eligible laundry provider.</p></div></article><article><b>03</b><div><h3>Enjoy the fresh start</h3><p>Follow your order and get your laundry back, fresh and ready.</p></div></article></div></div></section>

      <section className="provider-section wrap" id="providers"><div className="provider-card"><div><span className="mini-label">FOR LOCAL LAUNDRY PROS</span><h2>Good at laundry?<br /><em>Grow with us.</em></h2><p>Meet new customers, choose the work that fits your schedule, and build your local laundry business.</p><a className="button button-dark" href="/washers">Apply as a washer <span>→</span></a></div><div className="provider-graphic"><span className="provider-circle">wm</span><span className="provider-star">✳</span><span className="provider-caption">LOCAL PEOPLE.<br />FRESH POSSIBILITIES.</span></div></div></section>

      <footer className="footer"><div className="wrap footer-inner"><a className="brand brand-footer" href="#"><span className="brand-mark">w</span><span>WashMate</span></a><span>Made for a lighter laundry day.</span><a href="/help">Customer help & complaints</a><span>© {new Date().getFullYear()} WashMate</span></div></footer>
    </main>
  );
}
