import Link from "next/link";
import StripeOnboarding from "@/components/StripeOnboarding";
import StripeDashboardLink from "@/components/StripeDashboardLink";

export default function WasherStripeOnboardingPage() {
  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/washer/payouts">Back to payments</Link>
      </nav>
      <section className="wrap" style={{ maxWidth: 760, padding: "56px 20px 100px" }}>
        <span className="mini-label">WASHER PAYOUT SETUP</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Set up your Stripe payouts</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          Stripe securely collects the identity and bank details needed to send your WashMate earnings.
          WashMate receives only the account status needed to confirm that transfers are enabled.
        </p>
        <div style={{ marginTop: 24, padding: 22, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <StripeOnboarding />
          <StripeDashboardLink />
        </div>
      </section>
    </main>
  );
}
