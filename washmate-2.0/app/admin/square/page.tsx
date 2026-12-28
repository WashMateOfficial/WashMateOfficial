import Link from "next/link";

export default function AdminSquareRetiredPage() {
  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/admin/payout-settings">Contractor payouts</Link>
      </nav>
      <section className="wrap" style={{ maxWidth: 680, padding: "64px 20px 100px" }}>
        <span className="mini-label">PAYMENT PROVIDER UPDATE</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Square is retired for new WashMate payments.</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          New customer checkout and washer payouts are moving to Stripe Connect. Legacy Square records and webhook handling remain available for historical reconciliation only.
        </p>
        <Link className="button button-dark" href="/admin/stripe">Open Stripe Connect setup</Link>
      </section>
    </main>
  );
}
