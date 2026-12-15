import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Laundry Pickup & Delivery Provider Opportunity | WashMate Kansas City",
  description: "Apply to become an independent WashMate laundry provider in the Kansas City metro. Set your availability, share your equipment and service area, and apply online.",
  alternates: { canonical: "/jobs/washer" },
  openGraph: {
    title: "Become a WashMate Laundry Provider",
    description: "Help Kansas City customers get laundry picked up, washed, folded and returned. Apply to join the WashMate provider network.",
    type: "website",
  },
};

export default function WasherJobListingPage() {
  return (
    <main className="washer-page">
      <nav className="nav wrap">
        <Link className="brand" href="/" aria-label="WashMate home"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/">← Back to WashMate</Link>
      </nav>

      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> NOW RECRUITING · KANSAS CITY METRO</span>
        <h1>Independent Laundry<br /><em>Service Provider</em></h1>
        <p>Help local customers get laundry day back. WashMate is building its network of dependable independent laundry providers across the Greater Kansas City area.</p>
        <div className="booking-progress"><span className="progress-active" /><span /><span /><small>PROVIDER OPPORTUNITY · APPLICATIONS OPEN</small></div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 22 }}>
          <Link className="button button-dark" href="/washers">Apply to WashMate <span>→</span></Link>
          <span style={{ alignSelf: "center", color: "#64756a", fontSize: 13 }}>Online application · Provider screening required</span>
        </div>
      </section>

      <section className="section wrap">
        <div className="section-heading"><div><span className="mini-label">THE OPPORTUNITY</span><h2>Make laundry work<br /><em>work for you.</em></h2></div><p>WashMate connects customers who need laundry pickup and delivery with local providers who can complete the work.</p></div>
        <div className="service-grid">
          <article className="service-card"><span className="service-icon">01</span><span className="service-title">Receive local orders</span><span className="service-detail">Be considered for laundry requests in the ZIP codes and service categories you support.</span></article>
          <article className="service-card"><span className="service-icon">02</span><span className="service-title">Choose your availability</span><span className="service-detail">Tell WashMate when you are available. Orders are offered based on service coverage and operational needs.</span></article>
          <article className="service-card"><span className="service-icon">03</span><span className="service-title">Build your local work</span><span className="service-detail">Help customers with pickup, washing, drying, folding and return delivery according to each accepted order.</span></article>
        </div>
      </section>

      <section className="how-section">
        <div className="wrap how-inner">
          <div><span className="mini-label">WHAT YOU NEED</span><h2>Ready to take<br /><em>on laundry?</em></h2></div>
          <div className="steps">
            <article><b>01</b><div><h3>Washer and dryer access</h3><p>Reliable access to equipment you can use to complete customer laundry orders.</p></div></article>
            <article><b>02</b><div><h3>Transportation</h3><p>A reliable vehicle and ability to pick up and return orders in your approved service area.</p></div></article>
            <article><b>03</b><div><h3>Phone and supplies</h3><p>A smartphone with internet access, detergent and basic laundry supplies.</p></div></article>
            <article><b>04</b><div><h3>Dependability and screening</h3><p>Clear communication, careful handling of customer items, and completion of WashMate&apos;s provider review. Any required background screening will have separate disclosures and authorization.</p></div></article>
          </div>
        </div>
      </section>

      <section className="provider-section wrap">
        <div className="provider-card">
          <div><span className="mini-label">SERVICE AREA</span><h2>Greater Kansas City<br /><em>and nearby communities.</em></h2><p>WashMate is initially recruiting providers across the Kansas City metro in approved Missouri and Kansas ZIP codes. Your application will ask for your ZIP code and availability so the team can review local coverage.</p><Link className="button button-dark" href="/washers">Start provider application <span>→</span></Link></div>
          <div className="provider-graphic"><span className="provider-circle">wm</span><span className="provider-star">✳</span><span className="provider-caption">LOCAL PEOPLE.<br />FRESH POSSIBILITIES.</span></div>
        </div>
      </section>

      <section className="section wrap">
        <div className="section-heading"><div><span className="mini-label">IMPORTANT DETAILS</span><h2>Before you<br /><em>apply.</em></h2></div><p>This is an independent provider opportunity, not a promise of employment or a guaranteed number of orders.</p></div>
        <div style={{ maxWidth: 760, display: "grid", gap: 12, color: "#53675a", lineHeight: 1.7 }}>
          <p><strong>Provider status:</strong> Applications are reviewed before a provider can receive or accept customer orders. Applying does not create an active provider account or guarantee approval.</p>
          <p><strong>Compensation:</strong> Provider payout terms and any applicable service requirements must be reviewed and accepted during onboarding before you take an order. Order volume is not guaranteed.</p>
          <p><strong>Screening:</strong> WashMate may require additional identity, eligibility or background screening. Any legally required disclosures and separate authorization will be provided before a screening report is obtained.</p>
          <p><strong>Equipment and care:</strong> Providers are responsible for accurately describing their equipment, capacity, service area and availability, and for following customer instructions and WashMate handling standards.</p>
        </div>
        <div style={{ marginTop: 28 }}><Link className="button button-dark" href="/washers">Apply to become a provider <span>→</span></Link></div>
      </section>

      <footer className="footer"><div className="wrap footer-inner"><Link className="brand brand-footer" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><span>Made for a lighter laundry day.</span><Link href="/help">Customer help & complaints</Link><span>© {new Date().getFullYear()} WashMate</span></div></footer>
    </main>
  );
}
