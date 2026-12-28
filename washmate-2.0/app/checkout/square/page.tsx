import Link from "next/link";

export default function SquareCheckoutRetiredPage() {
  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link></nav>
      <section className="wrap" style={{ maxWidth: 620, padding: "72px 20px 100px" }}>
        <div style={{ background: "#fff", borderRadius: 24, padding: 36 }}>
          <span className="mini-label">PAYMENT PROVIDER UPDATE</span>
          <h1 style={{ margin: "16px 0" }}>Square checkout has been retired.</h1>
          <p style={{ color: "#637168", lineHeight: 1.6 }}>
            WashMate now uses Stripe for customer checkout and washer payouts. If you received an older Square link, contact WashMate so we can issue a current secure checkout link.
          </p>
          <p><a href="mailto:washmate56@gmail.com">washmate56@gmail.com</a></p>
          <Link className="button button-dark" href="/account">Go to my account</Link>
        </div>
      </section>
    </main>
  );
}
