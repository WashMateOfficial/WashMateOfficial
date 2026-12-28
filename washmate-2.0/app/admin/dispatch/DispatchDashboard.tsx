"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type Order = {
  id: string;
  order_number: number;
  status: string;
  provider_id: string | null;
  provider_name: string | null;
  pickup_address: Record<string, unknown> | null;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  service_type: string | null;
  estimated_weight_lbs: number | null;
  estimated_bag_count: number | null;
  total_cents: number;
  currency: string;
  created_at: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  payment_status: string | null;
  payment_provider: string | null;
  pickup_zip: string | null;
  broadcast_count: number;
  broadcast_email_sent_count: number;
  broadcast_push_sent_count: number;
};
type Queue = { orders: Order[] };

function dollars(cents: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: (currency || "usd").toUpperCase() }).format(cents / 100);
}
function addressLabel(address: Record<string, unknown> | null) {
  if (!address) return "Pickup address unavailable";
  return [address.address ?? address.address_line1 ?? address.street, address.unit ?? address.address_line2, address.city, address.state, address.zip ?? address.postal_code].filter(Boolean).join(", ");
}

export default function DispatchDashboard({ adminName }: { adminName: string }) {
  const [queue, setQueue] = useState<Queue>({ orders: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [checkoutLinks, setCheckoutLinks] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/dispatch", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load orders.");
      setQueue({ orders: body.orders ?? [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load orders.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createCheckoutLink(orderId: string, orderNumber: number) {
    setSaving(orderId);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_checkout_link", orderId }),
      });
      const body = await response.json();
      if (!response.ok || !body.checkoutUrl) throw new Error(body.error || "Could not create a secure checkout link.");
      setCheckoutLinks(current => ({ ...current, [orderId]: body.checkoutUrl }));
      setNotice(`Secure WashMate checkout link for order #${orderNumber} is ready. It expires in 30 minutes.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a secure checkout link.");
    } finally {
      setSaving(null);
    }
  }

  const awaitingClaim = queue.orders.filter(order => order.status === "pending_payment" && !order.provider_id);
  const awaitingPayment = queue.orders.filter(order => order.status === "pending_payment" && !!order.provider_id && order.payment_status === "pending");
  const paid = queue.orders.filter(order => !!order.provider_id && order.payment_status === "succeeded");

  return <main className="booking-page">
    <nav className="nav wrap">
      <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
      <div className="dispatch-nav-links">
        <Link className="booking-back" href="/admin/payout-settings">Contractor payouts</Link>
        <Link className="booking-back" href="/admin/square">Company Square account</Link>
        <Link className="booking-back" href="/admin/support">Customer service inbox</Link>
        <Link className="booking-back" href="/account">My account</Link>
      </div>
    </nav>
    <section className="booking-page-intro wrap">
      <span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE OPERATIONS</span>
      <h1>Order <em>dispatch.</em></h1>
      <p>Welcome, {adminName}. Every approved washer receives the order notification. The first washer to successfully claim it gets the job; customer payment is collected by WashMate after the claim.</p>
    </section>
    <section className="dispatch-content wrap">
      <div className="dispatch-panel">
        <div className="dispatch-panel-heading">
          <div><span className="mini-label">ADMIN DISPATCH QUEUE</span><h2>Broadcast and payment status</h2></div>
          <button className="button button-light" type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
        </div>
        <p className="dispatch-help" style={{ marginBottom: 18 }}>
          Washer eligibility does not depend on being online, a usual service area, or having a personal Square account.
          The system sends the same order notification to all approved washers and uses a database-enforced first-claim-wins assignment.
        </p>
        <div className="equipment-grid" style={{ marginBottom: 20 }}>
          <div className="dispatch-empty"><strong>{awaitingClaim.length}</strong><br />Broadcast · awaiting first claim</div>
          <div className="dispatch-empty"><strong>{awaitingPayment.length}</strong><br />Claimed · awaiting customer payment</div>
          <div className="dispatch-empty"><strong>{paid.length}</strong><br />Paid · assigned washer</div>
        </div>
        {notice ? <p role="status" className="dispatch-notice">{notice}</p> : null}
        {error ? <p role="alert" className="dispatch-notice">{error}</p> : null}
        {loading ? <p className="dispatch-empty">Loading current orders…</p> : queue.orders.length === 0 ? (
          <p className="dispatch-empty">No orders are waiting for dispatch or payment review.</p>
        ) : queue.orders.map(order => {
          const waitingForClaim = order.status === "pending_payment" && !order.provider_id;
          const waitingForPayment = order.status === "pending_payment" && !!order.provider_id && order.payment_status === "pending";
          return <article className="dispatch-claimed-order" key={order.id}>
            <div style={{ flex: 1, minWidth: 250 }}>
              <strong>WashMate #{order.order_number} · {order.status.replaceAll("_", " ")}</strong>
              <p>{order.customer_name} · {dollars(order.total_cents, order.currency)}</p>
              {order.customer_email ? <small>Customer email: {order.customer_email}</small> : null}
              {order.customer_phone ? <small>Customer phone: {order.customer_phone}</small> : null}
              <small>{addressLabel(order.pickup_address)}</small>
              <small>ZIP {order.pickup_zip || "not available"} · {order.service_type || "Laundry"} · {order.estimated_weight_lbs ?? "—"} lb · {order.estimated_bag_count ?? "—"} bags</small>
              <small>Pickup: {order.pickup_window_start ? new Date(order.pickup_window_start).toLocaleString("en-US", { timeZone: "America/Chicago" }) : "Not scheduled"}{order.pickup_window_end ? ` – ${new Date(order.pickup_window_end).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT` : ""}</small>
              <small>Received {new Date(order.created_at).toLocaleString()}</small>
              <small>Broadcast recipients: {order.broadcast_count} · Email sent: {order.broadcast_email_sent_count} · Push sent: {order.broadcast_push_sent_count}</small>
              {order.provider_id ? <small>Assigned washer: {order.provider_name || "Assigned washer"}</small> : null}
              <small>Payment: {order.payment_status || "not recorded"}{order.payment_provider ? ` · ${order.payment_provider}` : ""}</small>
            </div>
            <div style={{ minWidth: 240, display: "grid", gap: 8, alignContent: "start" }}>
              {waitingForClaim ? <strong>Broadcast sent · waiting for first washer to claim</strong> : null}
              {waitingForPayment ? <>
                <strong>Washer claimed · customer payment pending</strong>
                <button className="button button-dark" type="button" disabled={saving === order.id} onClick={() => void createCheckoutLink(order.id, order.order_number)}>
                  {saving === order.id ? "Creating link…" : "Create secure WashMate checkout link"}
                </button>
              </> : null}
              {order.provider_id && order.payment_status === "succeeded" ? <strong>Payment confirmed · washer assigned</strong> : null}
              {checkoutLinks[order.id] ? <>
                <a href={checkoutLinks[order.id]} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>Open secure checkout link</a>
                <button className="button button-light" type="button" onClick={() => {
                  void navigator.clipboard.writeText(checkoutLinks[order.id]);
                  setNotice(`Checkout link for order #${order.order_number} copied.`);
                }}>Copy checkout link</button>
                <button className="button button-light" type="button" disabled={saving === order.id} onClick={() => void createCheckoutLink(order.id, order.order_number)}>Regenerate link</button>
              </> : null}
            </div>
          </article>;
        })}
      </div>
      <aside className="dispatch-panel">
        <h2>Dispatch and payment rules</h2>
        <ol>
          <li>Customer booking is saved without charging the card.</li>
          <li>Every approved washer receives the same order notification, regardless of online status or usual service area.</li>
          <li>The first washer to successfully claim the order wins. The database prevents a second washer from claiming it.</li>
          <li>Full pickup address is visible only to the assigned washer.</li>
          <li>After the claim, WashMate collects the customer&apos;s full payment through the company Square merchant account.</li>
          <li>A verified Square payment event confirms the order and creates the contractor earning ledger entry.</li>
        </ol>
      </aside>
    </section>
  </main>;
}
