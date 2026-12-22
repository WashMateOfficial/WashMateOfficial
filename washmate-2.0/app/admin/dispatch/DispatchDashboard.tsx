"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type Provider = { id: string; name: string; services: string[]; zipCodes: string[] };
type Order = {
  id: string; order_number: number; status: string; provider_id: string | null; pickup_address: Record<string, unknown> | null;
  pickup_window_start: string | null; pickup_window_end: string | null; service_type: string | null;
  estimated_weight_lbs: number | null; estimated_bag_count: number | null; total_cents: number;
  currency: string; created_at: string; customer_name: string; customer_email: string; customer_phone: string; payment_status: string | null;
  payment_provider: string | null; pickup_zip: string | null; booking_details: Record<string, unknown> | null;
};
type Queue = { orders: Order[]; providers: Provider[] };

function dollars(cents: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: (currency || "usd").toUpperCase() }).format(cents / 100);
}
function addressLabel(address: Record<string, unknown> | null) {
  if (!address) return "Pickup address unavailable";
  return [address.address ?? address.address_line1 ?? address.street, address.unit ?? address.address_line2, address.city, address.state, address.zip ?? address.postal_code].filter(Boolean).join(", ");
}

export default function DispatchDashboard({ adminName }: { adminName: string }) {
  const [queue, setQueue] = useState<Queue>({ orders: [], providers: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [checkoutLinks, setCheckoutLinks] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [squareConnected, setSquareConnected] = useState(false);
  const [squareStatusLoading, setSquareStatusLoading] = useState(true);
  const [squareConnecting, setSquareConnecting] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/dispatch", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load orders.");
      setQueue({ orders: body.orders ?? [], providers: body.providers ?? [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load orders.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    let active = true;
    fetch("/api/square/connect/status", { cache: "no-store" })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("status unavailable")))
      .then(body => { if (active) setSquareConnected(body.connected === true); })
      .catch(() => { if (active) setSquareConnected(false); })
      .finally(() => { if (active) setSquareStatusLoading(false); });
    return () => { active = false; };
  }, []);

  async function connectWashMateSquare() {
    setSquareConnecting(true); setError("");
    try {
      const response = await fetch("/api/square/connect/start", { method: "POST" });
      const body = await response.json();
      if (!response.ok || !body.authorizationUrl) throw new Error(body.error || "Could not start Square connection.");
      window.location.assign(body.authorizationUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start Square connection.");
      setSquareConnecting(false);
    }
  }

  async function assign(orderId: string) {
    const providerId = choices[orderId];
    if (!providerId) return;
    setSaving(orderId); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, providerId }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not assign this order.");
      if (body.checkoutUrl) setCheckoutLinks(current => ({ ...current, [orderId]: body.checkoutUrl }));
      setNotice(`Order #${body.orderNumber} assigned. A secure Square checkout link is ready and expires in 30 minutes. Copy it to send to the customer.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not assign this order.");
    } finally { setSaving(null); }
  }

  async function createCheckoutLink(orderId: string) {
    setSaving(orderId); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_checkout_link", orderId }),
      });
      const body = await response.json();
      if (!response.ok || !body.checkoutUrl) throw new Error(body.error || "Could not create a secure checkout link.");
      setCheckoutLinks(current => ({ ...current, [orderId]: body.checkoutUrl }));
      setNotice(`Secure checkout link for order #${body.orderNumber} is ready. It expires in 30 minutes.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a secure checkout link.");
    } finally { setSaving(null); }
  }

  const assignable = queue.orders.filter(order => order.status === "pending_payment" && order.payment_status === "pending" && !order.provider_id);
  const awaitingPayment = queue.orders.filter(order => order.status === "pending_payment");
  const providerOptions = (order: Order) => queue.providers.filter(provider => order.pickup_zip && provider.zipCodes.includes(order.pickup_zip));

  return <main className="booking-page">
    <nav className="nav wrap">
      <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
      <div className="dispatch-nav-links"><Link className="booking-back" href="/admin/support">Customer service inbox</Link><Link className="booking-back" href="/account">My account</Link></div>
    </nav>
    <section className="booking-page-intro wrap">
      <span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE OPERATIONS</span>
      <h1>Order <em>dispatch.</em></h1>
      <p>Welcome, {adminName}. New orders wait for an administrator to assign an approved, Square-connected washer. Customers pay only after assignment.</p>
    </section>
    <section className="dispatch-content wrap">
      <div className="dispatch-panel">
        <div className="dispatch-panel-heading"><div><span className="mini-label">ADMIN DISPATCH QUEUE</span><h2>Orders awaiting washer assignment</h2></div><button className="button button-light" type="button" onClick={() => void refresh()} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button></div>
        <div className="dispatch-empty" style={{ marginBottom: 18 }}>
          <strong>{squareStatusLoading ? "Checking Square…" : squareConnected ? "Square is connected" : "Square account needs connecting"}</strong><br />
          {squareConnected ? "Washers must connect an active Square account before they can be assigned an order." : "WashMate’s Square setup is not connected. Washer checkout links cannot be issued until Square is connected."}
          {!squareConnected ? <div style={{ marginTop: 12 }}><button className="button button-dark" type="button" disabled={squareConnecting || squareStatusLoading} onClick={() => void connectWashMateSquare()}>{squareConnecting ? "Connecting…" : "Connect WashMate Square"}</button></div> : null}
        </div>
        <div className="equipment-grid" style={{ marginBottom: 20 }}>
          <div className="dispatch-empty"><strong>{assignable.length}</strong><br />Awaiting washer assignment</div>
          <div className="dispatch-empty"><strong>{awaitingPayment.filter(order => !!order.provider_id).length}</strong><br />Assigned · awaiting customer payment</div>
          <div className="dispatch-empty"><strong>{queue.providers.length}</strong><br />Approved active washers</div>
        </div>
        {notice ? <p role="status" className="dispatch-notice">{notice}</p> : null}
        {error ? <p role="alert" className="dispatch-notice">{error}</p> : null}
        {loading ? <p className="dispatch-empty">Loading current orders…</p> : queue.orders.length === 0 ? <p className="dispatch-empty">No orders are waiting for administrator assignment yet.</p> : queue.orders.map(order => {
          const eligible = providerOptions(order);
          const canAssign = order.status === "pending_payment" && order.payment_status === "pending" && !order.provider_id;
          return <article className="dispatch-claimed-order" key={order.id}>
            <div style={{ flex: 1, minWidth: 250 }}>
              <strong>WashMate #{order.order_number} · {order.status.replaceAll("_", " ")}</strong>
              <p>{order.customer_name} · {dollars(order.total_cents, order.currency)}</p>
              {order.customer_email ? <small>Customer email: {order.customer_email}</small> : null}
              {order.customer_phone ? <small>Customer phone: {order.customer_phone}</small> : null}
              <small>{addressLabel(order.pickup_address)}</small>
              <small>ZIP {order.pickup_zip || "not available"} · {order.service_type || "Laundry"} · {order.estimated_weight_lbs ?? "—"} lb · {order.estimated_bag_count ?? "—"} bags</small>
              <small>Payment: {order.payment_status || "not recorded"}{order.payment_provider ? ` · ${order.payment_provider}` : ""}</small>
              {order.pickup_window_start ? <small>Pickup: {new Date(order.pickup_window_start).toLocaleString("en-US", { timeZone: "America/Chicago" })}{order.pickup_window_end ? ` – ${new Date(order.pickup_window_end).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT` : ""}</small> : null}
              <small>Received {new Date(order.created_at).toLocaleString()}</small>
            </div>
            {canAssign ? <div style={{ minWidth: 240, display: "grid", gap: 8, alignContent: "start" }}>
              <select aria-label={`Washer for order ${order.order_number}`} value={choices[order.id] ?? ""} onChange={event => setChoices(current => ({ ...current, [order.id]: event.target.value }))}>
                <option value="">Choose eligible washer…</option>
                {eligible.map(provider => <option key={provider.id} value={provider.id}>{provider.name} · {provider.services.join(", ")}</option>)}
              </select>
              <button className="button button-dark" type="button" disabled={!choices[order.id] || saving === order.id} onClick={() => void assign(order.id)}>{saving === order.id ? "Assigning…" : "Assign washer & create checkout link"}</button>
              {eligible.length === 0 ? <small>No approved active washer currently lists this pickup ZIP. Add provider approval, an active service, and ZIP coverage first.</small> : null}
            </div> : <div style={{ minWidth: 240, display: "grid", gap: 8 }}>
              <strong>{order.provider_id ? (order.payment_status === "succeeded" ? "Paid · assigned washer" : "Assigned · awaiting customer payment") : "Not yet assigned"}</strong>
              {order.provider_id && order.payment_status === "pending" && !checkoutLinks[order.id] ? <button className="button button-dark" type="button" disabled={saving === order.id} onClick={() => void createCheckoutLink(order.id)}>{saving === order.id ? "Creating link…" : "Create secure checkout link"}</button> : null}
              {checkoutLinks[order.id] ? <><a href={checkoutLinks[order.id]} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>Open secure checkout link</a><button className="button button-light" type="button" onClick={() => { void navigator.clipboard.writeText(checkoutLinks[order.id]); setNotice(`Checkout link for order #${order.order_number} copied.`); }}>Copy checkout link</button><button className="button button-light" type="button" disabled={saving === order.id} onClick={() => void createCheckoutLink(order.id)}>Regenerate link</button></> : null}
            </div>}
          </article>;
        })}
      </div>
      <aside className="dispatch-panel">
        <h2>Dispatch rules</h2>
        <ol>
          <li>New launch-period orders remain unassigned and are fulfilled by WashMate after Square confirms payment.</li>
          <li>Marketplace assignment remains available for future expansion; it is not required for owner-operated orders.</li>
          <li>Assignment is saved on the order and remains “placed” until the washer accepts it.</li>
          <li>Customer and provider notifications are not yet connected to this first admin dispatch screen.</li>
        </ol>
      </aside>
    </section>
  </main>;
}
