"use client";

import { useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";

type Order = {
  id: string;
  order_number: number;
  status: string;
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

export default function CustomerOrderTimeline({ orders, initialEvents }: {
  orders: Order[];
  initialEvents: OrderEvent[];
}) {
  const [events, setEvents] = useState(initialEvents);

  useEffect(() => {
    if (!orders.length) return;
    const supabase = createClient();
    const orderIds = new Set(orders.map((order) => order.id));
    const channel = supabase.channel("customer-order-timeline-" + orders.map((order) => order.id).join("-"))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "order_events" }, (payload) => {
        const incoming = payload.new as OrderEvent;
        if (!orderIds.has(incoming.order_id)) return;
        setEvents((current) => current.some((event) => event.id === incoming.id)
          ? current
          : [...current, incoming].sort((a, b) => a.created_at.localeCompare(b.created_at)));
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [orders]);

  if (!orders.length) return null;

  return (
    <section className="account-order-windows" aria-label="Live order timeline">
      <span className="mini-label">LIVE ORDER TIMELINE</span>
      <h2>Pickup and order progress</h2>
      {orders.map((order) => {
        const orderEvents = events.filter((event) => event.order_id === order.id);
        return (
          <article className="account-order-window" key={order.id}>
            <div>
              <strong>WashMate #{order.order_number}</strong>
              <small>Current status: {statusLabel(order.status)}</small>
            </div>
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
