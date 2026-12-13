import Link from "next/link";

export default function Home() {
  return (
    <main className="booking-page" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <nav className="nav wrap">
        <Link className="brand" href="/" aria-label="WashMate home">
          <span className="brand-mark">w</span><span>WashMate</span>
        </Link>
        <Link className="booking-back" href="/auth">Already have an account? Sign in</Link>
      </nav>

      <section className="wrap" style={{ flex: 1, width: "min(100% - 36px, 960px)", display: "flex", flexDirection: "column", justifyContent: "center", padding: "56px 0 90px" }}>
        <div style={{ textAlign: "center", marginBottom: 42 }}>
          <span className="eyebrow" style={{ justifyContent: "center" }}><span className="eyebrow-dot" /> LAUNDRY DAY, MADE LIGHTER</span>
          <h1 style={{ fontSize: "clamp(48px, 7vw, 76px)", margin: "22px 0 16px" }}>Welcome to<br /><em>WashMate.</em></h1>
          <p style={{ color: "var(--muted)", maxWidth: 520, margin: "0 auto", lineHeight: 1.8, fontSize: 15 }}>
            Choose how you’d like to use WashMate to get started.
          </p>
        </div>

        <div className="service-grid portal-choice-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 18 }}>
          <Link className="service-card" href="/auth?mode=signup&next=%2Fbook" style={{ minHeight: 260, padding: "clamp(24px, 4vw, 38px)", textDecoration: "none" }}>
            <span className="service-icon" aria-hidden="true">⌂</span>
            <span className="service-title" style={{ fontSize: 22 }}>Customer Portal</span>
            <span className="service-detail" style={{ fontSize: 13, maxWidth: 340 }}>
              Create or access your customer account, save your details, get a laundry estimate, and arrange pickup.
            </span>
            <span className="service-bottom" style={{ width: "100%" }}>
              <strong>Continue as a customer</strong><span className="circle-arrow">↗</span>
            </span>
          </Link>

          <Link className="service-card" href="/auth?mode=signup&next=%2Fwashers" style={{ minHeight: 260, padding: "clamp(24px, 4vw, 38px)", textDecoration: "none" }}>
            <span className="service-icon" aria-hidden="true">✳</span>
            <span className="service-title" style={{ fontSize: 22 }}>Washer Portal</span>
            <span className="service-detail" style={{ fontSize: 13, maxWidth: 340 }}>
              Apply to join the WashMate washer network and access provider tools after approval.
            </span>
            <span className="service-bottom" style={{ width: "100%" }}>
              <strong>Continue as a washer</strong><span className="circle-arrow">↗</span>
            </span>
          </Link>
        </div>

        <p style={{ textAlign: "center", color: "var(--muted)", fontSize: 11, lineHeight: 1.7, margin: "24px auto 0", maxWidth: 580 }}>
          Customer bookings are available in active service areas. Washer access is reviewed separately and is not granted automatically by creating an account.
        </p>
      </section>

      <footer className="footer">
        <div className="wrap footer-inner">
          <Link className="brand brand-footer" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
          <span>Made for a lighter laundry day.</span>
          <Link href="/help">Customer help</Link>
          <span>© {new Date().getFullYear()} WashMate</span>
        </div>
      </footer>
rom "next/link";

export default function Home() {
  return (
    <main className="booking-page" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <nav className="nav wrap">
        <Link className="brand" href="/" aria-label="WashMate home">
          <span className="brand-mark">w</span><span>WashMate</span>
        </Link>
        <Link className="booking-back" href="/auth">Already have an account? Sign in</Link>
      </nav>

      <section className="wrap" style={{ flex: 1, width: "min(100% - 36px, 960px)", display: "flex", flexDirection: "column", justifyContent: "center", padding: "56px 0 90px" }}>
        <div style={{ textAlign: "center", marginBottom: 42 }}>
          <span className="eyebrow" style={{ justifyContent: "center" }}><span className="eyebrow-dot" /> LAUNDRY DAY, MADE LIGHTER</span>
          <h1 style={{ fontSize: "clamp(48px, 7vw, 76px)", margin: "22px 0 16px" }}>Welcome to<br /><em>WashMate.</em></h1>
          <p style={{ color: "var(--muted)", maxWidth: 520, margin: "0 auto", lineHeight: 1.8, fontSize: 15 }}>
            Choose how you’d like to use WashMate to get started.
          </p>
        </div>

        <div className="service-grid portal-choice-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 18 }}>
          <Link className="service-card" href="/auth?mode=signup&next=%2Fbook" style={{ minHeight: 260, padding: "clamp(24px, 4vw, 38px)", textDecoration: "none" }}>
            <span className="service-icon" aria-hidden="true">⌂</span>
            <span className="service-title" style={{ fontSize: 22 }}>Customer Portal</span>
            <span className="service-detail" style={{ fontSize: 13, maxWidth: 340 }}>
              Create or access your customer account, save your details, get a laundry estimate, and arrange pickup.
            </span>
            <span className="service-bottom" style={{ width: "100%" }}>
              <strong>Continue as a customer</strong><span className="circle-arrow">↗</span>
            </span>
          </Link>

          <Link className="service-card" href="/auth?mode=signup&next=%2Fwashers" style={{ minHeight: 260, padding: "clamp(24px, 4vw, 38px)", textDecoration: "none" }}>
            <span className="service-icon" aria-hidden="true">✳</span>
            <span className="service-title" style={{ fontSize: 22 }}>Washer Portal</span>
            <span className="service-detail" style={{ fontSize: 13, maxWidth: 340 }}>
              Apply to join the WashMate washer network and access provider tools after approval.
            </span>
            <span className="service-bottom" style={{ width: "100%" }}>
              <strong>Continue as a washer</strong><span className="circle-arrow">↗</span>
            </span>
          </Link>
        </div>

        <p style={{ textAlign: "center", color: "var(--muted)", fontSize: 11, lineHeight: 1.7, margin: "24px auto 0", maxWidth: 580 }}>
          Customer bookings are available in active service areas. Washer access is reviewed separately and is not granted automatically by creating an account.
        </p>
      </section>

      <footer className="footer">
        <div className="wrap footer-inner">
          <Link className="brand brand-footer" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
          <span>Made for a lighter laundry day.</span>
          <Link href="/help">Customer help</Link>
          <span>© {new Date().getFullYear()} WashMate</span>
        </div>
      </footer>
      <style jsx>{`
        @media (max-width: 640px) {
          .service-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </main>
  );
}
