import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../../lib/supabase/server";
import { createAdminClient } from "../../../lib/supabase/admin";
import WorkloadOverrideForm from "./WorkloadOverrideForm";

type OrderRow = {
  id: string;
  order_number: number;
  customer_id: string;
  provider_id: string | null;
  status: string;
  pickup_address: Record<string, unknown>;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  requested_pickup_window_start: string | null;
  requested_pickup_window_end: string | null;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  estimated_weight_lbs: number | null;
  estimated_bag_count: number | null;
  service_type: string | null;
  created_at: string;
  booking_details: Record<string, unknown>;
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}
function addressLabel(address: Record<string, unknown>) {
  return [address.address, address.unit, address.city, address.state, address.zip].filter(Boolean).join(", ");
}

export default async function AdminDispatchPage() {
  const userClient = await createClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) redirect("/auth");
  const { data: profile } = await userClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") redirect("/account");

  const admin = createAdminClient();
  const { data, error } = await admin.from("orders")
    .select("id,order_number,customer_id,provider_id,status,pickup_address,pickup_window_start,pickup_window_end,requested_pickup_window_start,requested_pickup_window_end,subtotal_cents,tax_cents,total_cents,estimated_weight_lbs,estimated_bag_count,service_type,created_at,booking_details")
    .in("status", ["pending_payment","placed","pickup_scheduled","picked_up","processing","ready","out_for_delivery","delivered"])
    .order("created_at", { ascending: false }).limit(200);
  const orders = (data ?? []) as OrderRow[];
  const providerIds = [...new Set(orders.map(order => order.provider_id).filter((id): id is string => Boolean(id)))];
  const { data: providerProfiles } = providerIds.length
    ? await admin.from("profiles").select("id,full_name,phone").in("id", providerIds)
    : { data: [] as { id: string; full_name: string | null; phone: string | null }[] };
  const providers = new Map((providerProfiles ?? []).map(provider => [provider.id, provider]));
  const orderIds = orders.map(order => order.id);
  const { data: paymentRows } = orderIds.length
    ? await admin.from("payments").select("order_id,status,amount_cents").in("order_id", orderIds)
    : { data: [] as { order_id: string; status: string; amount_cents: number }[] };
  const payments = new Map((paymentRows ?? []).map(payment => [payment.order_id, payment]));
  const { data: holdRows } = orderIds.length
    ? await admin.from("pickup_window_holds").select("order_id,status").in("order_id", orderIds)
    : { data: [] as { order_id: string; status: string }[] };
  const pickupHolds = new Map((holdRows ?? []).map(hold => [hold.order_id, hold.status]));

  const manualReview = orders.filter(order => pickupHolds.get(order.id) === "manual_review").length;
  const unassigned = orders.filter(order => order.status === "placed" && !order.provider_id && pickupHolds.get(order.id) !== "manual_review").length;
  const scheduled = orders.filter(order => order.status === "pickup_scheduled").length;
  const inProgress = orders.filter(order => ["picked_up","processing","ready","out_for_delivery"].includes(order.status)).length;

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><div className="dispatch-nav-links"><Link className="booking-back" href="/admin/support">Customer service inbox</Link><Link className="booking-back" href="/admin/receipts">Private receipt archive</Link><Link className="booking-back" href="/account">My account</Link></div></nav>
      <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE OPERATIONS</span><h1>Pickup <em>dispatch.</em></h1><p>Every paid pickup request is recorded here and made available to eligible washers in their nearby dispatch board.</p></section>
      <section className="dispatch-content wrap">
        <WorkloadOverrideForm />
        <div className="dispatch-panel">
          <div className="dispatch-panel-heading"><div><span className="mini-label">LIVE OPERATIONS QUEUE</span><h2>Pickup requests</h2></div><span className="dispatch-count">{orders.length} orders</span></div>
          <div className="equipment-grid" style={{ marginBottom: 24 }}>
            <div className="dispatch-empty"><strong>{unassigned}</strong><br />Paid · awaiting washer claim</div>
            <div className="dispatch-empty"><strong>{scheduled}</strong><br />Pickup window scheduled</div>
            <div className="dispatch-empty"><strong>{inProgress}</strong><br />Picked up / in fulfillment</div><div className="dispatch-empty"><strong>{manualReview}</strong><br />Paid · pickup review required</div>
          </div>
          {error ? <p className="dispatch-notice">Could not load the operations queue.</p> : null}
          {orders.length === 0 ? <p className="dispatch-empty">No pickup requests have been recorded yet.</p> : orders.map(order => {
            const details = (order.booking_details ?? {}) as Record<string, unknown>;
            const contact = (details.contact ?? {}) as Record<string, unknown>;
            const provider = order.provider_id ? providers.get(order.provider_id) : null;
            const holdStatus = pickupHolds.get(order.id);
            return <article className="dispatch-claimed-order" key={order.id}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <strong>WashMate #{order.order_number} · {order.status.replaceAll("_"," ")}</strong>
                <p>{addressLabel(order.pickup_address)}</p>
                {holdStatus === "manual_review" ? <small style={{ color: "#9a3b2e", fontWeight: 700 }}>Pickup reservation needs manual review · excluded from washer dispatch</small> : null}
                {order.requested_pickup_window_start ? <small>Customer-selected window: {new Date(order.requested_pickup_window_start).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} – {new Date(order.requested_pickup_window_end ?? order.requested_pickup_window_start).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT</small> : null}
                <small>{[contact.firstName,contact.lastName].filter(Boolean).join(" ")} · {String(contact.phone ?? "")} · {String(contact.email ?? "")}</small>
                <small>{order.estimated_bag_count ?? "—"} bags · {order.estimated_weight_lbs ?? "—"} estimated lb · {money(payments.get(order.id)?.amount_cents ?? order.total_cents)} · Payment: {payments.get(order.id)?.status ?? "not recorded"}</small>
                <small>{holdStatus === "manual_review" ? "Dispatch: held for operations review" : provider ? `Washer: ${provider.full_name ?? provider.id}${provider.phone ? ` · ${provider.phone}` : ""}` : order.status === "placed" ? "Dispatch: available to eligible nearby washers" : "Washer not assigned"}</small>
                {order.pickup_window_start ? <small>Pickup window: {new Date(order.pickup_window_start).toLocaleString()} – {order.pickup_window_end ? new Date(order.pickup_window_end).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}) : ""}</small> : null}
                <small>Requested {new Date(order.created_at).toLocaleString()}</small>
              </div>
            </article>;
          })}
        </div>
        <div className="dispatch-panel"><h2>How dispatch works</h2><ol><li>Stripe confirms payment and WashMate records the pickup request.</li><li>The request appears for approved washers with an active service location within the matching radius.</li><li>A washer claims a route of up to five nearby orders and selects a one-hour pickup window.</li><li>WashMate records the assignment and status changes; customers receive pickup notifications.</li></ol><p className="dispatch-help">Orders with unverified pickup coordinates are held out of washer matching and need operations review.</p></div>
      </section>
    </main>
  );
}
