import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "../../../../lib/supabase/server";
import { createAdminClient } from "../../../../lib/supabase/admin";
import { sendWashMateEmail } from "../../../../lib/resend";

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

    if (process.env.STRIPE_ENVIRONMENT?.trim().toLowerCase() !== "sandbox"
      || !process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_")
      || !process.env.STRIPE_WEBHOOK_SECRET?.trim().startsWith("whsec_")) {
      return NextResponse.json({ error: "Stripe sandbox checkout is not fully configured. No payment link was created." }, { status: 503 });
    }

    const body = await request.json().catch(() => null);
    const orderId = typeof body?.orderId === "string" ? body.orderId : "";
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (body?.action !== "create_checkout_link" || !uuid.test(orderId)) {
      return NextResponse.json({ error: "Provide a valid assigned order to prepare its secure Stripe checkout link." }, { status: 400 });
    }

    const db = createAdminClient();
    const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: pickupHold, error: holdError }] = await Promise.all([
      db.from("orders").select("id,order_number,customer_id,provider_id,status,booking_details")
        .eq("id", orderId).maybeSingle(),
      db.from("payments").select("id,status,provider_id,payment_provider")
        .eq("order_id", orderId).maybeSingle(),
      db.from("pickup_window_holds").select("status,expires_at")
        .eq("order_id", orderId).maybeSingle(),
    ]);
    if (orderError || paymentError || holdError) throw orderError ?? paymentError ?? holdError;
    if (!order || order.status !== "pending_payment" || !order.provider_id || !payment
      || payment.status !== "pending" || payment.provider_id !== order.provider_id
      || payment.payment_provider !== "stripe") {
      return NextResponse.json({ error: "This order is not assigned and awaiting Stripe customer payment." }, { status: 409 });
    }
    if (!pickupHold || pickupHold.status !== "held" || new Date(pickupHold.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: "The pickup reservation has expired. The customer must submit a new request with a fresh pickup window." }, { status: 409 });
    }

    const now = new Date();
    const holdExpiry = new Date(now.getTime() + 40 * 60 * 1000).toISOString();
    const { data: renewedHold, error: renewError } = await db.from("pickup_window_holds")
      .update({ expires_at: holdExpiry, updated_at: now.toISOString() })
      .eq("order_id", orderId).eq("status", "held").gt("expires_at", now.toISOString())
      .select("order_id").maybeSingle();
    if (renewError || !renewedHold) throw renewError ?? new Error("The pickup reservation expired before checkout could be prepared.");

    const checkoutToken = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
    const expiresAt = new Date(now.getTime() + 35 * 60 * 1000).toISOString();
    const { error: expireError } = await db.from("payment_checkout_sessions").update({
      expires_at: now.toISOString(),
    }).eq("order_id", orderId).is("used_at", null);
    if (expireError) throw expireError;
    const { error: tokenError } = await db.from("payment_checkout_sessions").upsert({
      token_hash: tokenHash, order_id: orderId, customer_id: order.customer_id,
      expires_at: expiresAt, used_at: null,
    }, { onConflict: "order_id" });
    if (tokenError) throw tokenError;

    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const checkoutUrl = new URL("/checkout/stripe", baseUrl);
    checkoutUrl.searchParams.set("token", checkoutToken);
    const booking = (order.booking_details ?? {}) as Record<string, unknown>;
    const contact = (booking.contact ?? {}) as Record<string, unknown>;
    const customerEmail = typeof contact.email === "string" ? contact.email : "";
    let customerNotified = false;
    if (customerEmail) {
      const emailResult = await sendWashMateEmail({
        to: customerEmail,
        subject: `Your WashMate order #${order.order_number} is ready for secure payment`,
        text: `Your washer has been assigned. Complete your secure Stripe checkout within 35 minutes: ${checkoutUrl.toString()}\\n\\nYou have not been charged yet.`,
        html: `<h2>Your WashMate order is ready</h2><p>Your washer has been assigned. Complete secure Stripe checkout within 35 minutes.</p><p><a href="${checkoutUrl.toString()}">Continue to Stripe checkout</a></p><p>You have not been charged yet.</p>`,
        idempotencyKey: `admin-stripe-checkout-ready/${orderId}`,
      });
      customerNotified = emailResult.ok;
      if (!emailResult.ok) console.error("WashMate admin Stripe checkout email failed:", emailResult.error);
    }

    return NextResponse.json({
      ok: true, orderNumber: order.order_number, checkoutUrl: checkoutUrl.toString(),
      checkoutExpiresAt: expiresAt, customerNotified,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Stripe checkout link creation failed." }, { status: 500 });
  }
}
