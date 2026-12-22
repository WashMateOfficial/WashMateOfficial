"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "../../../lib/supabase/client";

type ClaimedOrder = {
  id: string;
  order_number: number;
  status: string;
  pickup_address: Record<string, unknown>;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
};

function addressLabel(address: Record<string, unknown>) {
  return [
    address.address_line1 ?? address.address,
    address.address_line2 ?? address.unit,
    address.city,
    address.state,
    address.postal_code ?? address.zip,
  ].filter((part) => typeof part === "string" && part.trim()).join(", ") || "Pickup address";
}

export default function WasherDispatchPage() {
  const supabase = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState<string | null>(null);
  const [isProvider, setIsProvider] = useState(false);
  const [loading, setLoading] = useState(true);
  const [claimed, setClaimed] = useState<ClaimedOrder[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (id: string) => {
    const { data, error } = await supabase.from("orders")
      .select("id,order_number,status,pickup_address,pickup_window_start,pickup_window_end,delivery_window_start,delivery_window_end")
      .eq("provider_id", id)
      .in("status", ["pickup_scheduled", "picked_up", "processing", "ready", "out_for_delivery"])
      .order("pickup_window_start", { ascending: true });
    if (error) setNotice(error.message);
    else setClaimed((data ?? []) as ClaimedOrder[]);
  }, [supabase]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!active) return;
      if (!user) {
        window.location.assign("/auth");
        return;
      }
      setUserId(user.id);
      const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (!active) return;
      setIsProvider(profile?.role === "provider");
      if (profile?.role === "provider") await refresh(user.id);
      if (active) setLoading(false);
    }
    void initialize();
    return () => { active = false; };
  }, [supabase, refresh]);

  async function markPickedUp(orderId: string) {
    if (!userId) return;
    setBusy(true);
    setNotice("");
    const { error } = await supabase.rpc("mark_order_picked_up", { p_order_id: orderId });
    if (error) setNotice(error.message);
    else {
      setNotice("Marked as picked up. The customer has received an in-app notification.");
      await refresh(userId);
    }
    setBusy(false);
  }

  async function advanceOrder(orderId: string, status: string) {
    if (!userId) return;
    const rpcByStatus: Record<string, string> = {
      picked_up: "wm_mark_order_processing",
      processing: "wm_mark_order_ready",
      ready: "wm_mark_order_out_for_delivery",
      out_for_delivery: "wm_mark_order_delivered",
    };
    const rpc = rpcByStatus[status];
    if (!rpc) return;
    setBusy(true);
    setNotice("");
    const { error } = await supabase.rpc(rpc, { p_order_id: orderId });
    if (error) setNotice(error.message);
    else {
      setNotice(status === "ready"
        ? "Marked in route. The customer has been notified of a one-hour drop-off window."
        : status === "out_for_delivery"
          ? "Order marked delivered. The customer has been notified."
          : "Order progress updated and the customer has been notified.");
      await refresh(userId);
    }
    setBusy(false);
  }

  return (
    <main className="booking-page dispatch-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <div className="dispatch-nav-links"><Link className="booking-back" href="/washer/equipment">My equipment</Link><Link className="booking-back" href="/washer/payouts">Payments</Link><Link className="booking-back" href="/account">My account</Link></div>
      </nav>
      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> WASHER DISPATCH</span>
        <h1>Your assigned orders.<br /><em>Ready to go.</em></h1>
        <p>WashMate administrators assign paid orders to approved washers. Open the pickup address in your preferred map app, then keep the customer updated at each step.</p>
      </section>
      <section className="dispatch-content wrap">
        {loading ? <p className="dispatch-empty">Loading your assigned orders…</p> : !isProvider ? (
          <div className="dispatch-empty"><h2>Washer access required</h2><p>This dispatch board is available to approved washer accounts.</p></div>
        ) : (
          <div className="dispatch-panel">
            <div className="dispatch-panel-heading"><div><span className="mini-label">YOUR ASSIGNED PICKUPS</span><h2>Work queue</h2></div><span className="dispatch-count">{claimed.length} active</span></div>
            <p className="dispatch-help">Only orders assigned to your washer account after successful customer payment appear here. Customer address details are provided for fulfillment and navigation.</p>
            {claimed.length ? claimed.map((order) => {
              const destination = encodeURIComponent(addressLabel(order.pickup_address));
              const appleMaps = "https://maps.apple.com/?daddr=" + destination;
              const googleMaps = "https://www.google.com/maps/dir/?api=1&destination=" + destination;
              return (
                <article className="dispatch-claimed-order" key={order.id}>
                  <div style={{ flex: 1, minWidth: 250 }}>
                    <strong>WashMate #{order.order_number}</strong>
                    <p>{addressLabel(order.pickup_address)}</p>
                    <small>Status: {order.status.replaceAll("_", " ")} · {order.pickup_window_start ? new Date(order.pickup_window_start).toLocaleString("en-US", { timeZone: "America/Chicago" }) : "Pickup window pending"}{order.pickup_window_end ? " – " + new Date(order.pickup_window_end).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " CT" : ""}</small>
                    {order.delivery_window_start && order.delivery_window_end ? <small>Drop-off ETA: {new Date(order.delivery_window_start).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })}–{new Date(order.delivery_window_end).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT</small> : null}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 10 }}>
                      <a href={appleMaps} target="_blank" rel="noreferrer">Open in Apple Maps</a>
                      <a href={googleMaps} target="_blank" rel="noreferrer">Open in Google Maps</a>
                    </div>
                  </div>
                  {order.status === "pickup_scheduled" ? <button className="button button-light" type="button" disabled={busy} onClick={() => void markPickedUp(order.id)}>Mark picked up</button> :
                    <button className="button button-light" type="button" disabled={busy} onClick={() => void advanceOrder(order.id, order.status)}>{order.status === "picked_up" ? "Start processing" : order.status === "processing" ? "Mark ready" : order.status === "ready" ? "Mark in route" : "Mark delivered"}</button>}
                </article>
              );
            }) : <p className="dispatch-empty">You do not have any assigned, paid pickups right now. New assignments will appear here after the customer completes checkout.</p>}
          </div>
        )}
        {notice && <p className="dispatch-notice" role="status">{notice}</p>}
      </section>
    </main>
  );
}
