import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "../../../../lib/supabase/server";
import { createAdminClient } from "../../../../lib/supabase/admin";
import { getSquarePlatformAccessToken } from "../../../../lib/payments/square";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorize(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") {
    return { response: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  }
  return { user };
}

function pickupZip(address: unknown): string | null {
  if (!address || typeof address !== "object") return null;
  const record = address as Record<string, unknown>;
  const value = String(record.zip ?? record.postal_code ?? "").trim();
  return /^[0-9]{5}$/.test(value) ? value : null;
}

export async function GET(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const db = createAdminClient();
    const { data: orders, error: ordersError } = await db.from("orders")
      .select("id,order_number,status,customer_id,provider_id,pickup_address,requested_pickup_window_start,requested_pickup_window_end,service_type,load_category,estimated_weight_lbs,estimated_bag_count,total_cents,currency,created_at,booking_details")
      .or("status.eq.pending_payment,and(status.eq.placed,provider_id.is.null)")
      .order("created_at", { ascending: true });
    if (ordersError) throw ordersError;

    const orderIds = (orders ?? []).map(row => row.id);
    const customerIds = [...new Set((orders ?? []).map(row => row.customer_id))];
    const providerIds = [...new Set((orders ?? []).map(row => row.provider_id).filter((id): id is string => Boolean(id)))];
    const [
      { data: paymentRows, error: paymentError },
      { data: customerRows, error: customerError },
      { data: providerRows, error: providerError },
      { data: broadcastRows, error: broadcastError },
    ] = await Promise.all([
      orderIds.length ? db.from("payments").select("order_id,status,payment_provider,amount_cents,created_at").in("order_id", orderIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      customerIds.length ? db.from("profiles").select("id,full_name").in("id", customerIds) : Promise.resolve({ data: [], error: null }),
      providerIds.length ? db.from("profiles").select("id,full_name").in("id", providerIds) : Promise.resolve({ data: [], error: null }),
      orderIds.length ? db.from("washer_order_broadcasts").select("order_id,washer_id,email_status,push_status").in("order_id", orderIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (paymentError) throw paymentError;
    if (customerError) throw customerError;
    if (providerError) throw providerError;
    if (broadcastError) throw broadcastError;

    const paymentByOrder = new Map<string, { status: string; payment_provider: string | null; amount_cents: number }>();
    for (const payment of paymentRows ?? []) {
      if (!paymentByOrder.has(payment.order_id) || payment.status === "succeeded") paymentByOrder.set(payment.order_id, payment);
    }
    const customerById = new Map((customerRows ?? []).map(row => [row.id, row.full_name]));
    const providerById = new Map((providerRows ?? []).map(row => [row.id, row.full_name]));
    const broadcastsByOrder = new Map<string, typeof broadcastRows>();
    for (const row of broadcastRows ?? []) {
      const existing = broadcastsByOrder.get(row.order_id) ?? [];
      broadcastsByOrder.set(row.order_id, [...existing, row]);
    }

    const resultOrders = (orders ?? []).map(order => {
      const payment = paymentByOrder.get(order.id);
      const booking = (order.booking_details ?? {}) as Record<string, unknown>;
      const contact = (booking.contact ?? {}) as Record<string, unknown>;
      const broadcasts = broadcastsByOrder.get(order.id) ?? [];
      return {
        ...order,
        pickup_window_start: order.requested_pickup_window_start,
        pickup_window_end: order.requested_pickup_window_end,
        customer_name: customerById.get(order.customer_id) || [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Customer",
        customer_email: String(contact.email ?? ""),
        customer_phone: String(contact.phone ?? ""),
        payment_status: payment?.status ?? null,
        payment_provider: payment?.payment_provider ?? null,
        pickup_zip: pickupZip(order.pickup_address),
        provider_name: order.provider_id ? providerById.get(order.provider_id) ?? "Assigned washer" : null,
        broadcast_count: broadcasts.length,
        broadcast_email_sent_count: broadcasts.filter(row => row.email_status === "sent").length,
        broadcast_push_sent_count: broadcasts.filter(row => row.push_status === "sent").length,
      };
    });
    return NextResponse.json({ orders: resultOrders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load dispatch queue." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const environment = process.env.SQUARE_ENVIRONMENT === "production" ? "production" : "sandbox";
    const host = new URL(request.url).hostname;
    try {
      await getSquarePlatformAccessToken();
    } catch {
      return NextResponse.json({ error: "WashMate's company Square merchant account is not configured. No checkout link was created." }, { status: 503 });
    }
    if (host === "washmate-2-0-preview-tpt9.onrender.com" && environment !== "sandbox") {
      return NextResponse.json({ error: "The WashMate preview can issue Sandbox checkout links only." }, { status: 503 });
    }
    if (environment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") {
      return NextResponse.json({ error: "Live Square checkout is disabled. No live checkout link was created." }, { status: 503 });
    }
    if (environment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED !== "true") {
      return NextResponse.json({ error: "Live Square checkout is blocked until WashMate's tax treatment and checkout tax configuration are verified. No checkout link was created." }, { status: 503 });
    }
    const body = await request.json().catch(() => null);
    const orderId = typeof body?.orderId === "string" ? body.orderId : "";
    if (body?.action !== "create_checkout_link") {
      return NextResponse.json({ error: "Manual washer assignment is disabled. Orders are broadcast to all approved washers; the first washer to claim an order receives it." }, { status: 409 });
    }
    const providerId = "";
    return NextResponse.json({ error: "Manual washer assignment is disabled. Use the approved-washer broadcast and first-claim workflow." }, { status: 409 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Assignment failed." }, { status: 500 });
  }
}
