import Link from "next/link";

export default function PayoutSettingsPage() {
  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link></nav>
      <section className="wrap" style={{ maxWidth: 640, padding: "56px 20px 100px" }}>
        <span className="mini-label">ADMIN · CONTRACTOR PAYOUT POLICY</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Contractor compensation</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          WashMate is the customer-facing merchant and collects the full customer payment.
          Approved washers are paid separately as contractors; they do not connect personal Square accounts.
        </p>
        <section style={{ marginTop: 24, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>1 bag · customer laundry price</strong><strong>$25.00</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>2 bags · customer laundry price</strong><strong>$35.00</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>3 bags · customer laundry price</strong><strong>$45.00</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>Contractor share</strong><strong>65% of laundry subtotal</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>Pickup/delivery fee paid to contractor</strong><strong>$5.99 per order</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>WashMate gross share</strong><strong>35% of laundry subtotal</strong></div>
          </div>
          <p style={{ color: "#637168", fontSize: 13, lineHeight: 1.6, margin: "18px 0 0" }}>
            Square processing fees, refunds, taxes, and operating expenses are accounted for separately.
            WashMate's 35% gross share is not net profit. Four or more bags require a custom quote.
            Contractor earnings must be reviewed and approved before a payout is scheduled.
          </p>
        </section>
      </section>
    </main>
  );
}
