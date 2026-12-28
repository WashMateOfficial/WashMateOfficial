import Link from "next/link";

export default function AdminStripePage() {
  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/admin/payout-settings">Contractor payouts</Link>
      </nav>
      <section className="wrap" style={{ maxWidth: 820, padding: "56px 20px 100px" }}>
        <span className="mini-label">ADMIN · STRIPE CONNECT</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>WashMate Stripe staging setup</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          WashMate staging uses Stripe sandbox mode only. New customer charges are made on the WashMate platform account;
          approved washer earnings are transferred separately after delivery confirmation.
        </p>
        <section style={{ marginTop: 24, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <h2>Required before washer onboarding</h2>
          <p style={{ color: "#637168", lineHeight: 1.6 }}>
            The selected marketplace configuration makes WashMate responsible for payment fees, fraud operations, refunds,
            disputes, and negative balances. Switch the Stripe Dashboard to test mode, enable Radar for Platforms, and accept the platform loss-liability terms before
            creating connected washer accounts.
          </p>
          <a className="button button-dark" href="https://dashboard.stripe.com/settings/connect/platform-profile" target="_blank" rel="noreferrer">
            Open Stripe Connect platform profile
          </a>
        </section>
        <section style={{ marginTop: 18, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <h2>Secure staging credentials</h2>
          <p style={{ color: "#637168", lineHeight: 1.6 }}>
            Add `STRIPE_SECRET_KEY` (sk_test), `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (pk_test), and `STRIPE_WEBHOOK_SECRET` directly to the Render preview
            service environment. Do not paste secret keys into WashMate messages or source code. The server rejects live secret keys.
          </p>
          <Link className="button button-light" href="https://dashboard.render.com/web/srv-dcdjuiek1f9s738saku0" target="_blank" rel="noreferrer">
            Open Render preview environment
          </Link>
        </section>
        <section style={{ marginTop: 18, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <h2>Washer payouts</h2>
          <p style={{ color: "#637168", lineHeight: 1.6 }}>
            Use the payout page to review earnings and release eligible sandbox transfers. The release action checks delivered order
            status, admin approval, successful Stripe payment, and the washer&apos;s active transfers capability.
          </p>
          <Link className="button button-light" href="/admin/payout-settings">Open contractor payouts</Link>
        </section>
      </section>
    </main>
  );
}
