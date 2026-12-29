"use client";

import { useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";

type Order = {
  id: string;
  order_number: number;
  status: string;
  provider_id: string | null;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
};

type OrderEvent = {
  id: string;
  order_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  message: string | null;
  created_at: string;
};

function statusLabel(status: string) {
  return status.replaceAll("_", " ");
}

function CustomerCheckoutAction({ orderId, washerClaimed }: { orderId: string; washerClaimed: boolean }) {
  const [checkoutUrl, setCheckoutUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function prepareCheckout() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.checkoutUrl !== "string") {
        throw new Error(result.error || "Secure checkout could not be prepared.");
      }
      setCheckoutUrl(result.checkoutUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Secure checkout could not be prepared.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      {checkoutUrl ? (
        <a className="button button-dark" href={checkoutUrl}>Continue to secure checkout <span>→</span></a>
      ) : (
        <button className="button button-dark" type="button" disabled={busy} onClick={() => void prepareCheckout()}>
          {busy ? "Preparing secure checkout…" : "Complete payment"}
        </button>
      )}
      <small style={{ display: "block", marginTop: 8 }}>{washerClaimed ? "A washer has claimed this order. It is not confirmed until payment succeeds." : "Payment is required before this order is sent to approved washers. You have not been charged yet."}</small>
      {error ? <p role="alert" style={{ color: "#9b2c2c", marginTop: 8 }}>{error}</p> : null}
    </div>
  );
}

export default function CustomerOrderTimeline({ customerId, orders, initialEvents }: {
  customerId: string;
  orders: Order[];
  initialEvents: OrderEvent[];
}) {
  const [liveOrders, setLiveOrders] = useState(orders);
  const [events, setEvents] = useState(initialEvents);

  useEffect(() => {
    setLiveOrders(orders);
  }, [orders]);

  useEffect(() => {
    if (!orders.length) return;
    const supabase = createClient();
    const orderIds = new Set(orders.map((order) => order.id));
    const channel = supabase.channel("customer-order-timeline-" + customerId)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders", filter: "customer_id=eq." + customerId }, (payload) => {
        const incoming = payload.new as Order;
        if (!orderIds.has(incoming.id)) return;
        setLiveOrders((current) => current.map((order) => order.id === incoming.id
          ? { ...order, status: incoming.status, provider_id: incoming.provider_id, pickup_window_start: incoming.pickup_window_start, pickup_window_end: incoming.pickup_window_end, delivery_window_start: incoming.delivery_window_start, delivery_window_end: incoming.delivery_window_end }
          : order));
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "order_events" }, (payload) => {
        const incoming = payload.new as OrderEvent;
        if (!orderIds.has(incoming.order_id)) return;
        setEvents((current) => current.some((event) => event.id === incoming.id)
          ? current
          : [...current, incoming].sort((a, b) => a.created_at.localeCompare(b.created_at)));
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [customerId, orders]);

  if (!liveOrders.length) return null;

  return (
    <section className="account-order-windows" aria-label="Live order timeline">
      <span className="mini-label">LIVE ORDER TIMELINE</span>
      <h2>Pickup and order progress</h2>
      {liveOrders.map((order) => {
        const orderEvents = events.filter((event) => event.order_id === order.id);
        return (
          <article className="account-order-window" key={order.id}>
            <div>
              <strong>WashMate #{order.order_number}</strong>
              <small>Current status: {statusLabel(order.status)}</small>
            </div>
            {order.status === "pending_payment" && (
              <CustomerCheckoutAction orderId={order.id} washerClaimed={Boolean(order.provider_id)} />
            )}
            {order.pickup_window_start && <p><strong>Pickup window</strong><br />{new Date(order.pickup_window_start).toLocaleString()} – {order.pickup_window_end ? new Date(order.pickup_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}</p>}
            {order.delivery_window_start && order.delivery_window_end && <p><strong>Drop-off ETA</strong><br />{new Date(order.delivery_window_start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} – {new Date(order.delivery_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>}
            <ol className="account-order-event-list">
              {orderEvents.map((event) => (
                <li key={event.id}>
                  <span>{event.message || (event.to_status ? "Order updated: " + statusLabel(event.to_status) : "Order update")}</span>
                  <small>{new Date(event.created_at).toLocaleString()}</small>
                </li>
              ))}
              {!orderEvents.length && <li><span>Your washer’s progress updates will appear here as each step is completed.</span></li>}
            </ol>
          </article>
        );
      })}
    </section>
  );
}
