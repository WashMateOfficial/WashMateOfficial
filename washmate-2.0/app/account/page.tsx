import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../lib/supabase/server";
import { createAdminClient } from "../../lib/supabase/admin";
import CustomerNotifications from "../components/CustomerNotifications";

export default async function AccountPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth");

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, role")
    .eq("id", user.id)
    .maybeSingle();

  const { data: orderRows } = await supabase.from("orders")
    .select("id,order_number,status,pickup_window_start,pickup_window_end")
    .eq("customer_id", user.id).in("status", ["pending_payment","placed","pickup_scheduled","picked_up","processing","ready","out_for_delivery","delivered"])
    .order("created_at", { ascending: false }).limit(10);
  const admin = createAdminClient();
  const { data: paidPayments } = await admin.from("payments")
    .select("order_id,stripe_checkout_session_id")
    .eq("customer_id", user.id).eq("status", "succeeded");
  const paidSessionByOrder = new Map((paidPayments ?? []).map((payment) => [payment.order_id, payment.stripe_checkout_session_id]));
  const pickupOrders = (orderRows ?? []).filter((order) => order.status !== "pending_payment" || paidSessionByOrder.has(order.id));

  const { data: notifications } = await supabase.from("customer_notifications")
    .select("id,order_id,notification_type,title,message,read_at,created_at,pickup_window_start,pickup_window_end")
    .eq("customer_id", user.id).order("created_at", { ascending: false }).limit(10);

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <form action="/auth/signout" method="post"><button className="booking-back" type="submit">Sign out</button></form>
      </nav>
      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> YOUR WASHMATE ACCOUNT</span>
        <h1>Hello{profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}.<br /><em>Welcome in.</em></h1>
        <p>Your WashMate account keeps your bookings, pickup updates, and payment receipts together.</p>
      </section>
      <section className="wrap" style={{ maxWidth: 760, paddingBottom: 100 }}>
        <div className="customer-form" style={{ background: "#fff", borderRadius: 24, padding: "clamp(24px, 5vw, 48px)" }}>
          <span className="mini-label">ACCOUNT STATUS</span>
          <h2 style={{ marginTop: 12 }}>You’re signed in.</h2>
          <p style={{ color: "#69756d" }}>{user.email}</p>
          <p style={{ marginTop: 16 }}>Account type: <strong>{profile?.role ?? "customer"}</strong></p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 28 }}>
            <Link className="button button-dark" href="/book">Start a booking <span>→</span></Link><Link className="button button-light" href="/account/receipts">View payment receipts <span>→</span></Link><Link className="button button-light" href="/account/support">Customer support <span>→</span></Link>
            <Link className="button button-light" href="/washers">Provider information <span>→</span></Link><Link className="button button-light" href="/laundromat/partner">Laundromat partnerships <span>→</span></Link>
            {profile?.role === "provider" && <><Link className="button button-light" href="/washer/dispatch">Open washer dispatch <span>→</span></Link><Link className="button button-light" href="/washer/equipment">Manage washer capacity <span>→</span></Link></>}
            {profile?.role === "admin" && <><Link className="button button-light" href="/admin/dispatch">Open dispatch center <span>→</span></Link><Link className="button button-light" href="/admin/support">Customer service inbox <span>→</span></Link><Link className="button button-light" href="/admin/receipts">Private receipt archive <span>→</span></Link><Link className="button button-light" href="/admin/laundromats">Review laundromat applications <span>→</span></Link></>}
          </div>
          <p style={{ fontSize: 13, color: "#69756d", marginTop: 24 }}>Paid orders appear below after Stripe verifies payment. Provider matching and dispatch are separate steps; washer dispatch is available only to approved provider accounts.</p>
          {pickupOrders?.length ? <section className="account-order-windows"><span className="mini-label">YOUR ORDERS</span><h2>Pickup and order status</h2>{pickupOrders.map((order) => <article className="account-order-window" key={order.id}><div><strong>WashMate #{order.order_number}</strong><small>{order.status === "pending_payment" ? "awaiting pickup scheduling" : String(order.status).replaceAll("_", " ")}</small></div>{order.pickup_window_start ? <p><strong>Pickup window</strong><br />{new Date(order.pickup_window_start).toLocaleString()} – {new Date(order.pickup_window_end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p> : order.status === "pending_payment" && paidSessionByOrder.get(order.id) ? <p><Link href={`/schedule?session_id=${encodeURIComponent(paidSessionByOrder.get(order.id) ?? "")}`} style={{ color: "#2878C8", fontWeight: 700 }}>Choose your pickup time →</Link></p> : null}</article>)}</section> : null}
          <CustomerNotifications customerId={user.id} initialNotifications={notifications ?? []} />
        </div>
      </section>
    </main>
  );
}
