import Link from "next/link";

export default function PayoutSettingsPage() {
  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link></nav>
      <section className="wrap" style={{ maxWidth: 640, padding: "56px 20px 100px" }}>
        <span className="mini-label">ADMIN · PAYOUT POLICY</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Washer compensation</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>New WashMate orders use fixed washer compensation. The legacy percentage-based commission setting is no longer used for new orders.</p>
        <section style={{ marginTop: 24, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>Washer service compensation</strong><strong>$27 per standard bag</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>Additional bags</strong><strong>$27 each</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}><strong>Pickup/delivery payment</strong><strong>$5.99 per order</strong></div>
          </div>
          <p style={{ color: "#637168", fontSize: 13, lineHeight: 1.6, margin: "18px 0 0" }}>Customer pricing is $2.79/lb with a $35 minimum and a flat $5.99 pickup/delivery fee. Square processing estimates and actual seller-proceeds variance are recorded separately. Existing orders retain their saved pricing and accounting.</p>
        </section>
      </section>
    </main>
  );
}
