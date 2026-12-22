"use client";

import { useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";

type Notification = {
  id: string;
  order_id: string;
  notification_type: string;
  title: string;
  message: string;
  read_at: string | null;
  created_at: string;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
};

export default function CustomerNotifications({ customerId, initialNotifications }: {
  customerId: string;
  initialNotifications: Notification[];
}) {
  const [items, setItems] = useState(initialNotifications);
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel(`customer-notifications-${customerId}`)
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "customer_notifications",
        filter: `customer_id=eq.${customerId}`,
      }, (payload) => {
        const incoming = payload.new as Notification;
        setItems((current) => [incoming, ...current.filter((item) => item.id !== incoming.id)].slice(0, 10));
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [customerId]);

  async function markRead(id: string) {
    const supabase = createClient();
    const readAt = new Date().toISOString();
    const { error } = await supabase.from("customer_notifications").update({ read_at: readAt }).eq("id", id);
    if (!error) setItems((current) => current.map((item) => item.id === id ? { ...item, read_at: readAt } : item));
  }

  if (!items.length) return null;
  return (
    <section className="account-notifications" aria-label="Order notifications">
      <span className="mini-label">ORDER UPDATES</span>
      <h2>Notifications</h2>
      {items.map((item) => (
        <article className={item.read_at ? "account-notification" : "account-notification account-notification-unread"} key={item.id}>
          <div><strong>{item.title}</strong><p>{item.message}</p>{item.pickup_window_start && item.pickup_window_end && <p className="notification-window"><strong>Pickup window:</strong> {new Date(item.pickup_window_start).toLocaleString()} – {new Date(item.pickup_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>}{item.delivery_window_start && item.delivery_window_end && <p className="notification-window"><strong>Drop-off ETA:</strong> {new Date(item.delivery_window_start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} – {new Date(item.delivery_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>}<small>{new Date(item.created_at).toLocaleString()}</small></div>
          {!item.read_at && <button type="button" onClick={() => void markRead(item.id)}>Mark read</button>}
        </article>
      ))}
    </section>
  );
}
