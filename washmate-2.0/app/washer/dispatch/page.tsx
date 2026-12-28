"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "../../../lib/supabase/client";
import WasherPerformanceCard from "../../components/WasherPerformanceCard";

type ClaimedOrder = {
  id: string;
  order_number: number;
  status: string;
  pickup_address: Record<string, unknown>;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  requested_pickup_window_start: string | null;
  requested_pickup_window_end: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
};

type BroadcastOrder = {
  id: string;
  order_id: string;
  pickup_zip: string | null;
  service_type: string | null;
  estimated_weight_lbs: number | null;
  estimated_bag_count: number | null;
  requested_pickup_window_start: string | null;
  requested_pickup_window_end: string | null;
  orderTotalCents: number | null;
  washerPayoutCents: number | null;
  distanceMiles: number | null;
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
  const [available, setAvailable] = useState<BroadcastOrder[]>([]);
  const [distanceAvailable, setDistanceAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (id: string) => {
    const { data, error } = await supabase.from("orders")
      .select("id,order_number,status,pickup_address,pickup_window_start,pickup_window_end,requested_pickup_window_start,requested_pickup_window_end,delivery_window_start,delivery_window_end")
      .eq("provider_id", id)
      .in("status", ["pending_payment", "pickup_scheduled", "en_route_to_pickup", "arrived_at_pickup", "picked_up", "processing", "ready", "out_for_delivery"])
      .order("pickup_window_start", { ascending: true });
    if (error) setNotice(error.message);
    else setClaimed((data ?? []) as ClaimedOrder[]);

    try {
      const response = await fetch("/api/washer/dispatch/available", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Available orders could not be loaded.");
      setAvailable(Array.isArray(result.orders) ? result.orders as BroadcastOrder[] : []);
      setDistanceAvailable(result.distanceAvailable === true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Available orders could not be loaded.");
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    let dispatchChannel: ReturnType<typeof supabase.channel> | null = null;
    let ordersChannel: ReturnType<typeof supabase.channel> | null = null;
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
        await refresh(user.id);
        if (active) {
          dispatchChannel = supabase.channel("washer-dispatch-" + user.id)
            .on("postgres_changes", { event: "*", schema: "public", table: "washer_order_broadcasts", filter: "washer_id=eq." + user.id }, () => {
              void refresh(user.id);
            })
            .subscribe();
          ordersChannel = supabase.channel("washer-orders-" + user.id)
            .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders", filter: "provider_id=eq." + user.id }, () => {
              void refresh(user.id);
            })
            .subscribe();
        }
      }
      if (active) setLoading(false);
    }
    void initialize();
    return () => {
      active = false;
      if (dispatchChannel) void supabase.removeChannel(dispatchChannel);
      if (ordersChannel) void supabase.removeChannel(ordersChannel);
    };
  }, [supabase, refresh]);

  async function claimOrder(orderId: string) {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/washer/dispatch/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "This order is no longer available.");
      if (result.checkoutReady && result.customerNotified) {
        setNotice(`You claimed WashMate #${result.orderNumber}. The customer was sent a secure checkout link. Progress actions unlock after payment is confirmed.`);
      } else if (result.checkoutReady) {
        setNotice(`You claimed WashMate #${result.orderNumber}. The customer can complete checkout from their WashMate account; email delivery needs follow-up. Do not begin work until payment is confirmed.`);
      } else {
        setNotice(`${typeof result.message === "string" ? result.message : `You claimed WashMate #${result.orderNumber}, but customer checkout is not ready.`} Do not begin work until payment is confirmed.`);
      }
      if (userId) await refresh(userId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not claim this order.");
      if (userId) await refresh(userId);
    } finally {
      setBusy(false);
    }
  }


  async function advanceOrder(orderId: string, status: string) {
    if (!userId) return;
    const rpcByStatus: Record<string, string> = {
      pickup_scheduled: "wm_mark_order_en_route_to_pickup",
      en_route_to_pickup: "wm_mark_order_arrived_at_pickup",
      arrived_at_pickup: "wm_mark_order_pickup_completed",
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
      const messages: Record<string, string> = {
        pickup_scheduled: "You’re on your way. The customer has been notified.",
        en_route_to_pickup: "Arrival recorded. The customer has been updated.",
        arrived_at_pickup: "Pickup completed. The customer has been notified.",
        picked_up: "Washing started. The customer has been updated.",
        processing: "Order marked ready. The customer has been updated.",
        ready: "Marked in route. The customer has been notified of a one-hour drop-off window.",
        out_for_delivery: "Order marked delivered. The customer has been notified.",
      };
      setNotice(messages[status] ?? "Order progress updated and the customer has been notified.");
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
        <h1>New work.<br /><em>Ready to claim.</em></h1>
        <p>Every approved washer receives every new order opportunity, whether online or offline. Claim an available order to win it; the first successful claim is final. Your full pickup address appears only after you win the order.</p>
      </section>
      <section className="dispatch-content wrap">
        {!loading && isProvider ? <WasherPerformanceCard /> : null}
        {loading ? <p className="dispatch-empty">Loading your assigned orders…</p> : !isProvider ? (
          <div className="dispatch-empty"><h2>Washer access required</h2><p>This dispatch board is available to approved washer accounts.</p></div>
        ) : (
          <div className="dispatch-panel">
            <div className="dispatch-panel-heading"><div><span className="mini-label">NEW ORDER OPPORTUNITIES</span><h2>Available to claim</h2></div><span className="dispatch-count">{available.length} open</span></div>
            <p className="dispatch-help">These order summaries are broadcast to all approved washers at the same time. No washer needs to be online when the order arrives. Full street address is withheld until your claim succeeds.</p>
            {!distanceAvailable ? <p className="dispatch-help">Distance estimates will appear after your registered service address is saved with map coordinates.</p> : null}
            {available.length ? available.map((order) => (
              <article className="dispatch-claimed-order" key={order.id}>
                <div style={{ flex: 1, minWidth: 250 }}>
                  <strong>New WashMate order</strong>
                  <p>{order.pickup_zip ? `Pickup area ZIP ${order.pickup_zip}` : "Kansas City metro pickup"}</p>
                  <small>{order.estimated_bag_count ?? "—"} bags · {order.estimated_weight_lbs ? `${Number(order.estimated_weight_lbs).toFixed(1)} lb estimated` : "Weight pending"} · {order.service_type ?? "Laundry service"}</small>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "5px 12px", maxWidth: 360, marginTop: 10, fontSize: 13 }}>
                    <span>Customer order total</span><strong>{order.orderTotalCents === null ? "Unavailable" : `$${(order.orderTotalCents / 100).toFixed(2)}`}</strong>
                    <span>Your estimated payout</span><strong>{order.washerPayoutCents === null ? "Pending" : `$${(order.washerPayoutCents / 100).toFixed(2)}`}</strong>
                    <span>Approx. straight-line distance from your service address</span><strong>{order.distanceMiles === null ? "Unavailable" : `About ${order.distanceMiles.toFixed(1)} mi`}</strong>
                  </div>
                  {order.requested_pickup_window_start ? <small>Requested pickup: {new Date(order.requested_pickup_window_start).toLocaleString("en-US", { timeZone: "America/Chicago" })}</small> : null}
                </div>
                <button className="button button-dark" type="button" disabled={busy} onClick={() => void claimOrder(order.order_id)}>{busy ? "Claiming…" : "Claim this order"}</button>
              </article>
            )) : <p className="dispatch-empty">No open order opportunities right now. New broadcasts will appear here automatically.</p>}
            <div className="dispatch-panel-heading" style={{ marginTop: 28 }}><div><span className="mini-label">YOUR ASSIGNED PICKUPS</span><h2>Work queue</h2></div><span className="dispatch-count">{claimed.length} active</span></div>
            <p className="dispatch-help">Orders you successfully claimed appear here after assignment. Customer address details are provided for fulfillment and navigation.</p>
            {claimed.length ? claimed.map((order) => {
              const destination = encodeURIComponent(addressLabel(order.pickup_address));
              const pickupStart = order.pickup_window_start ?? order.requested_pickup_window_start;
              const pickupEnd = order.pickup_window_end ?? order.requested_pickup_window_end;
              const appleMaps = "https://maps.apple.com/?daddr=" + destination;
              const googleMaps = "https://www.google.com/maps/dir/?api=1&destination=" + destination;
              return (
                <article className="dispatch-claimed-order" key={order.id}>
                  <div style={{ flex: 1, minWidth: 250 }}>
                    <strong>WashMate #{order.order_number}</strong>
                    <p>{addressLabel(order.pickup_address)}</p>
                    <small>Status: {order.status.replaceAll("_", " ")} · {pickupStart ? new Date(pickupStart).toLocaleString("en-US", { timeZone: "America/Chicago" }) : "Pickup window pending"}{pickupEnd ? " – " + new Date(pickupEnd).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " CT" : ""}</small>
                    {order.delivery_window_start && order.delivery_window_end ? <small>Drop-off ETA: {new Date(order.delivery_window_start).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })}–{new Date(order.delivery_window_end).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT</small> : null}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 10 }}>
                      <a href={appleMaps} target="_blank" rel="noreferrer">Open in Apple Maps</a>
                      <a href={googleMaps} target="_blank" rel="noreferrer">Open in Google Maps</a>
                    </div>
                  </div>
                  {order.status === "pending_payment" ? (
                    <div><button className="button button-light" type="button" disabled>Waiting for customer payment</button><small>Progress actions unlock automatically after the customer completes secure checkout.</small></div>
                  ) : (
                    <button className="button button-light" type="button" disabled={busy} onClick={() => void advanceOrder(order.id, order.status)}>
                      {order.status === "pickup_scheduled" ? "In route" :
                        order.status === "en_route_to_pickup" ? "I’ve arrived" :
                        order.status === "arrived_at_pickup" ? "Confirm pickup completed" :
                        order.status === "picked_up" ? "Start washing" :
                        order.status === "processing" ? "Mark ready" :
                        order.status === "ready" ? "Mark in route" : "Mark delivered"}
                    </button>
                  )}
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
