import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../../lib/supabase/server";
import { createAdminClient } from "../../../lib/supabase/admin";

type InternalReceipt = {
  id: string;
  receipt_number: number;
  order_id: string;
  customer_id: string;
  amount_cents: number;
  tax_cents: number;
  stripe_event_id: string;
  stripe_payment_intent_id: string | null;
  storage_path: string | null;
  issued_at: string;
  receipt_snapshot: Record<string, unknown>;
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default async function WashMateReceiptArchivePage() {
  const userClient = await createClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) redirect("/auth");
  const { data: profile } = await userClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") redirect("/account");

  const admin = createAdminClient();
  const { data, error } = await admin.from("washmate_receipts")
    .select("id,receipt_number,order_id,customer_id,amount_cents,tax_cents,stripe_event_id,stripe_payment_intent_id,storage_path,issued_at,receipt_snapshot")
    .order("issued_at", { ascending: false }).limit(500);
  const receipts = (data ?? []) as InternalReceipt[];

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/admin/dispatch">← Dispatch center</Link></nav>
      <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> PRIVATE FINANCIAL ARCHIVE</span><h1>WashMate <em>records.</em></h1><p>Internal receipt copies and payment references. This archive is not visible to customers or washers.</p></section>
      <section className="dispatch-content wrap">
        <div className="dispatch-panel">
          <div className="dispatch-panel-heading"><div><span className="mini-label">INTERNAL RECEIPTS</span><h2>Paid order archive</h2></div><span className="dispatch-count">{receipts.length} saved</span></div>
          {error ? <p className="dispatch-notice">The internal archive could not be loaded.</p> : null}
          {receipts.length === 0 ? <p className="dispatch-empty">No paid receipts have been created yet. New verified Stripe payments will be archived automatically.</p> : receipts.map(receipt => (
            <article className="dispatch-claimed-order" key={receipt.id}>
              <div><strong>WM-{receipt.receipt_number} · Order #{String(receipt.receipt_snapshot.orderNumber ?? "")}</strong><p>{money(receipt.amount_cents)} · Tax {money(receipt.tax_cents)}</p><small>Customer {receipt.customer_id} · {new Date(receipt.issued_at).toLocaleString()}</small><small>Stripe event: {receipt.stripe_event_id}</small></div>
              {receipt.storage_path ? <InternalReceiptLink storagePath={receipt.storage_path} /> : <span className="dispatch-count">File pending</span>}
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

async function InternalReceiptLink({ storagePath }: { storagePath: string }) {
  // The page itself is admin-only; a short-lived URL is generated server-side.
  const admin = createAdminClient();
  const { data } = await admin.storage.from("washmate-internal-records").createSignedUrl(storagePath, 120);
  return data?.signedUrl ? <a className="button button-light" href={data.signedUrl}>Open internal copy ↗</a> : <span className="dispatch-count">File unavailable</span>;
}
