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
  pickup_address: Record<string, unknown>;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  estimated_weight_lbs: number | null;
  status: string;
};
type Workload = {
  current_lbs: number;
  selected_lbs: number;
  projected_lbs: number;
  daily_limit_lbs: number;
  hard_ceiling_lbs: number;
  can_claim: boolean;
  message: string;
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
  const [isOnline, setIsOnline] = useState(false);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState<AvailableOrder[]>([]);
  const [claimed, setClaimed] = useState<ClaimedOrder[]>([]);
  const [workload, setWorkload] = useState<Workload | null>(null);
  const [workloadLoading, setWorkloadLoading] = useState(false);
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
        .select("id,order_number,pickup_address,pickup_window_start,pickup_window_end,estimated_weight_lbs,status")
        .eq("provider_id", id)
        .in("status", ["pickup_scheduled","picked_up","processing","ready","out_for_delivery"])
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
      if (profile?.role === "provider") {
        const { data: online, error: availabilityError } = await supabase.rpc("wm_get_washer_dispatch_availability");
        if (!active) return;
        if (availabilityError) setNotice(availabilityError.message);
        else setIsOnline(Boolean(online));
        if (!availabilityError && online) await refresh(user.id);
      }
      if (active) setLoading(false);
    }
    void initialize();
    return () => { active = false; };
  }, [supabase, refresh]);

  useEffect(() => {
    if (!userId || !isProvider || !windowStart) return;
    let active = true;
    setWorkloadLoading(true);
    supabase.rpc("wm_get_washer_daily_workload", {
      p_pickup_date: windowStart.slice(0, 10),
      p_order_ids: selected,
    }).then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setWorkload(null);
        setNotice(error.message);
      } else {
        const row = Array.isArray(data) ? data[0] : data;
        setWorkload(row as Workload);
      }
      setWorkloadLoading(false);
    });
    return () => { active = false; };
  }, [userId, isProvider, windowStart, selected, supabase]);

  const groups = useMemo(() => {
    const map = new Map<string, AvailableOrder[]>();
    for (const order of available) {
      const key = order.cluster_key || "Nearby";
      map.set(key, [...(map.get(key) ?? []), order]);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [available]);

  function toggleOrder(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((value) => value !== id) : current.length < 5 ? [...current, id] : current);
  }

  async function toggleAvailability() {
    if (!userId || availabilityLoading || busy) return;
    setAvailabilityLoading(true);
    setNotice("");
    const nextOnline = !isOnline;
    const { data, error } = await supabase.rpc("wm_set_washer_dispatch_availability", { p_is_online: nextOnline });
    if (error) setNotice(error.message);
    else {
      setIsOnline(Boolean(data));
      setSelected([]);
      setAvailable([]);
      if (data) {
        setNotice("You are online. Eligible paid orders with confirmed pickup times will appear here.");
        await refresh(userId);
      } else setNotice("You are offline. New orders are hidden and cannot be claimed.");
    }
    setAvailabilityLoading(false);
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

  return (
    <main className="booking-page dispatch-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <div className="dispatch-nav-links"><Link className="booking-back" href="/washer/equipment">My equipment</Link><Link className="booking-back" href="/account">My account</Link></div>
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
              <div className="dispatch-panel-heading"><div><span className="mini-label">WASHER AVAILABILITY</span><h2>{isOnline ? "You are online" : "You are offline"}</h2><p className="dispatch-help">Go online when you are ready to receive nearby pickup opportunities.</p></div><button className="button button-dark" type="button" onClick={() => void toggleAvailability()} disabled={availabilityLoading || busy}>{availabilityLoading ? "Updating…" : isOnline ? "Go offline" : "Go online"}</button></div>
            </div>
            <div className="dispatch-panel">
              <div className="dispatch-panel-heading"><div><span className="mini-label">AVAILABLE PICKUPS</span><h2>Build a nearby pickup route</h2></div><span className="dispatch-count">{available.length} available</span></div>
              <p className="dispatch-help">Orders are sorted by distance from your registered service address and grouped by pickup ZIP. The normal range is 15 miles; it can expand to 30 miles when local unclaimed demand reaches the configured threshold. Orders without verified map coordinates are held out of matching.</p>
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
              )) : <p className="dispatch-empty">{isOnline ? "No eligible orders are currently available near your service address." : "Go online to see nearby eligible orders."}</p>}
              <div className="dispatch-claim-row">
                <label className="form-field"><span>ONE-HOUR ARRIVAL WINDOW START</span><input type="datetime-local" value={windowStart} min={localDateTimeValue(new Date(Date.now() + 60000))} onChange={(event) => setWindowStart(event.target.value)} /></label>
                <div className="dispatch-window-note">This one-hour arrival window must fit inside each customer&apos;s selected two-hour window.</div>
              </div>
              <div className="dispatch-workload" role="status">
                <div className="dispatch-panel-heading"><div><span className="mini-label">DAILY WORKLOAD CHECK</span><h3>Washer capacity</h3></div><span className="dispatch-count">{workloadLoading ? "Checking…" : workload ? `${workload.projected_lbs} / ${workload.daily_limit_lbs} lb` : "Unavailable"}</span></div>
                {workload ? <>
                  <div className="dispatch-workload-stats">
                    <span>Already committed <strong>{workload.current_lbs} lb</strong></span>
                    <span>Selected orders <strong>{workload.selected_lbs} lb</strong></span>
                    <span>Projected total <strong>{workload.projected_lbs} lb</strong></span>
                  </div>
                  <p className={workload.can_claim ? "dispatch-workload-ok" : "dispatch-workload-blocked"}>{workload.message}</p>
                  <p className="dispatch-footnote">Standard daily limit: 120 lb. An administrator may approve a documented exception up to the absolute 200 lb ceiling.</p>
                </> : <p className="dispatch-workload-blocked">Workload could not be verified. Refresh before claiming orders.</p>}
              </div>
              <button className="button button-dark dispatch-claim-button" type="button" onClick={() => void claimSelected()} disabled={!isOnline || busy || workloadLoading || !workload || !workload.can_claim || selected.length === 0 || !windowStart}>
                {busy ? "Working…" : `Claim ${selected.length || ""} selected order${selected.length === 1 ? "" : "s"} →`}
              </button>
              <p className="dispatch-footnote">A route can include up to five orders, all within your permitted radius and within five miles of the first pickup. Claims are atomic: if an order has already been taken, the entire claim is rejected.</p>
            </div>
            <div className="dispatch-panel">
              <div className="dispatch-panel-heading"><div><span className="mini-label">YOUR PICKUP COMMITMENTS</span><h2>Active workload commitments</h2></div><span className="dispatch-count">{claimed.length} active</span></div>
              {claimed.length ? claimed.map((order) => (
                <article className="dispatch-claimed-order" key={order.id}>
                  <div><strong>WashMate #{order.order_number} · {order.status.replaceAll("_"," ")}</strong><p>{addressLabel(order.pickup_address)}</p><small>{order.estimated_weight_lbs ?? "Weight pending"} lb · {order.pickup_window_start ? new Date(order.pickup_window_start).toLocaleString() : "Window pending"} – {order.pickup_window_end ? new Date(order.pickup_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}</small></div>
                  {order.status === "pickup_scheduled" ? <button className="button button-light" type="button" disabled={busy} onClick={() => void markPickedUp(order.id)}>Mark picked up</button> : null}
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
