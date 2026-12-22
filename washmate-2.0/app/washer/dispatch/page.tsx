"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "../../../lib/supabase/client";

type AvailableOrder = {
  order_id: string;
  order_number: number;
  pickup_address: Record<string, unknown>;
  distance_from_washer_miles: number;
  effective_radius_miles: number;
  cluster_key: string;
  created_at: string;
};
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

function localDateTimeValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
function addressLabel(address: Record<string, unknown>) {
  return [address.address_line1 ?? address.address, address.address_line2 ?? address.unit, address.city, address.state, address.postal_code ?? address.zip]
    .filter((part) => typeof part === "string" && part.trim())
    .join(", ") || "Pickup address";
}

export default function WasherDispatchPage() {
  const supabase = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState<string | null>(null);
  const [isProvider, setIsProvider] = useState(false);
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState<AvailableOrder[]>([]);
  const [claimed, setClaimed] = useState<ClaimedOrder[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [windowStart, setWindowStart] = useState(() => {
    const nextHour = new Date();
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
    return localDateTimeValue(nextHour);
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (id: string) => {
    const [availableResult, claimedResult] = await Promise.all([
      supabase.rpc("available_pickup_orders"),
      supabase.from("orders")
        .select("id,order_number,status,pickup_address,pickup_window_start,pickup_window_end,delivery_window_start,delivery_window_end")
        .eq("provider_id", id)
        .in("status", ["pickup_scheduled", "picked_up", "processing", "ready", "out_for_delivery"])
        .order("pickup_window_start", { ascending: true }),
    ]);
    if (availableResult.error) setNotice(availableResult.error.message);
    else setAvailable((availableResult.data ?? []) as AvailableOrder[]);
    if (claimedResult.error) setNotice(claimedResult.error.message);
    else setClaimed((claimedResult.data ?? []) as ClaimedOrder[]);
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

  const groups = useMemo(() => {
    const map = new Map<string, AvailableOrder[]>();
    const oldestFirst = [...available].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    for (const order of oldestFirst) {
      const key = order.cluster_key || "Nearby";
      map.set(key, [...(map.get(key) ?? []), order]);
    }
    return [...map.entries()].sort((a, b) => Date.parse(a[1][0]?.created_at ?? "") - Date.parse(b[1][0]?.created_at ?? ""));
  }, [available]);

  function toggleOrder(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((value) => value !== id) : current.length < 5 ? [...current, id] : current);
  }

  async function claimSelected() {
    if (!userId || !selected.length || !windowStart) return;
    setBusy(true);
    setNotice("");
    const { error } = await supabase.rpc("claim_pickup_batch", {
      p_order_ids: selected,
      p_window_start: new Date(windowStart).toISOString(),
    });
    if (error) setNotice(error.message);
    else {
      setNotice("Pickup route claimed. Customers now have a one-hour arrival window inside their requested two-hour window.");
      setSelected([]);
      await refresh(userId);
    }
    setBusy(false);
  }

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
        <h1>Nearby orders.<br /><em>Smarter routes.</em></h1>
        <p>Claim nearby pickups and confirm a one-hour arrival window inside each customer&apos;s requested two-hour pickup window.</p>
      </section>
      <section className="dispatch-content wrap">
        {loading ? <p className="dispatch-empty">Loading your washer dispatch…</p> : !isProvider ? (
          <div className="dispatch-empty"><h2>Washer access required</h2><p>This dispatch board is available to approved washer accounts. Provider approval and a verified service address are required.</p></div>
        ) : (
          <>
            <div className="dispatch-panel">
              <div className="dispatch-panel-heading"><div><span className="mini-label">AVAILABLE PICKUPS</span><h2>Build a nearby pickup route</h2></div><span className="dispatch-count">{available.length} available</span></div>
              <p className="dispatch-help">The oldest unclaimed orders are prioritized first, with distance, service radius, equipment capacity, and pickup-window eligibility enforced. Your normal range is 15 miles; it can expand to 30 miles when local unclaimed demand reaches the configured threshold. Orders without verified map coordinates are held out of matching.</p>
              {groups.length ? groups.map(([group, orders]) => (
                <section className="dispatch-group" key={group}>
                  <h3>Pickup area · {group}</h3>
                  {orders.map((order) => (
                    <label className={selected.includes(order.order_id) ? "dispatch-order dispatch-order-selected" : "dispatch-order"} key={order.order_id}>
                      <input type="checkbox" checked={selected.includes(order.order_id)} onChange={() => toggleOrder(order.order_id)} disabled={busy || (!selected.includes(order.order_id) && selected.length >= 5)} />
                      <span className="dispatch-order-main"><strong>WashMate #{order.order_number}</strong><small>{addressLabel(order.pickup_address)}</small></span>
                      <span className="dispatch-distance">{Number(order.distance_from_washer_miles).toFixed(1)} mi</span>
                    </label>
                  ))}
                </section>
              )) : <p className="dispatch-empty">No eligible orders are currently available near your service address.</p>}
              <div className="dispatch-claim-row">
                <label className="form-field"><span>ONE-HOUR ARRIVAL WINDOW START</span><input type="datetime-local" value={windowStart} min={localDateTimeValue(new Date(Date.now() + 60000))} onChange={(event) => setWindowStart(event.target.value)} /></label>
                <div className="dispatch-window-note">This one-hour arrival window must fit inside each customer&apos;s selected two-hour window.</div>
              </div>
              <button className="button button-dark dispatch-claim-button" type="button" onClick={() => void claimSelected()} disabled={busy || selected.length === 0 || !windowStart}>
                {busy ? "Working…" : `Claim ${selected.length || ""} selected order${selected.length === 1 ? "" : "s"} →`}
              </button>
              <p className="dispatch-footnote">A route can include up to five orders, all within your permitted radius and within five miles of the first pickup. Claims are atomic: if an order has already been taken, the entire claim is rejected.</p>
            </div>
            <div className="dispatch-panel">
              <div className="dispatch-panel-heading"><div><span className="mini-label">YOUR ACTIVE ORDERS</span><h2>Work queue</h2></div><span className="dispatch-count">{claimed.length} active</span></div><p className="dispatch-help">Keep orders moving through each checkpoint. Mark an order in route only after it is clean, folded, and ready to return; the customer receives a one-hour drop-off window.</p>
              {claimed.length ? claimed.map((order) => (
                <article className="dispatch-claimed-order" key={order.id}>
                  <div><strong>WashMate #{order.order_number}</strong><p>{addressLabel(order.pickup_address)}</p><small>Status: {order.status.replaceAll("_", " ")} · {order.pickup_window_start ? new Date(order.pickup_window_start).toLocaleString() : "Pickup window pending"} – {order.pickup_window_end ? new Date(order.pickup_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}</small>{order.delivery_window_start && order.delivery_window_end && <small>Drop-off ETA: {new Date(order.delivery_window_start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}–{new Date(order.delivery_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small>}</div>
                  {order.status === "pickup_scheduled" ? <button className="button button-light" type="button" disabled={busy} onClick={() => void markPickedUp(order.id)}>Mark picked up</button> :
                    <button className="button button-light" type="button" disabled={busy} onClick={() => void advanceOrder(order.id, order.status)}>{order.status === "picked_up" ? "Start processing" : order.status === "processing" ? "Mark ready" : order.status === "ready" ? "Mark in route" : "Mark delivered"}</button>}
                </article>
              )) : <p className="dispatch-empty">You do not have any scheduled pickups right now.</p>}
            </div>
          </>
        )}
        {notice && <p className="dispatch-notice" role="status">{notice}</p>}
      </section>
    </main>
  );
}
