import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../../lib/supabase/server";

export const dynamic = "force-dynamic";

type Receipt = {
  id: string;
  receipt_number: number;
  order_id: string;
  amount_cents: number;
  tax_cents: number;
  currency: string;
  issued_at: string;
  receipt_snapshot: Record<string, unknown>;
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default async function CustomerReceiptsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth");
  const { data, error } = await supabase.from("customer_receipts")
    .select("id,receipt_number,order_id,amount_cents,tax_cents,currency,issued_at,receipt_snapshot")
    .eq("customer_id", user.id)
    .order("issued_at", { ascending: false })
    .limit(100);
  const receipts = (data ?? []) as Receipt[];

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">← My account</Link></nav>
      <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> YOUR RECEIPTS</span><h1>Payment <em>records.</em></h1><p>Your WashMate payment receipts are stored securely and available here whenever you need them.</p></section>
      <section className="dispatch-content wrap">
        {error ? <p className="dispatch-notice">We could not load your receipts right now. Please refresh or contact WashMate.</p> : null}
        {receipts.length === 0 ? <div className="dispatch-panel"><h2>No receipts yet</h2><p className="dispatch-empty">A digital receipt is created after Square confirms a successful payment.</p><Link className="button button-dark" href="/book">Start a booking →</Link></div> : (
          <div className="dispatch-panel">
            <div className="dispatch-panel-heading"><div><span className="mini-label">CUSTOMER COPY</span><h2>Your digital receipts</h2></div><span className="dispatch-count">{receipts.length} saved</span></div>
            {receipts.map(receipt => <article className="dispatch-claimed-order" key={receipt.id}>
              <div><strong>Receipt #{receipt.receipt_number} · Order #{String(receipt.receipt_snapshot.orderNumber ?? "")}</strong><p>{money(receipt.amount_cents)} paid · Tax {money(receipt.tax_cents)}</p><small>{new Date(receipt.issued_at).toLocaleString()}</small></div>
              <a className="button button-light" href={`/api/receipts/${receipt.id}`}>View receipt ↗</a>
            </article>)}
          </div>
        )}
      </section>
    </main>
  );
}
