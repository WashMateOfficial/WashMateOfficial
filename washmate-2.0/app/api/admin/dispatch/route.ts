import { NextResponse } from "next/server";
import { createRequestClient } from "../../../../lib/supabase/server";
import { createAdminClient } from "../../../../lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorize(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const { data: profile, error: profileError } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return { response: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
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
      .select("id,order_number,status,customer_id,provider_id,pickup_address,pickup_window_start,pickup_window_end,requested_pickup_window_start,requested_pickup_window_end,service_type,load_category,estimated_weight_lbs,estimated_bag_count,total_cents,currency,created_at")
      .in("status", ["placed", "pending_payment"]).is("provider_id", null).order("created_at", { ascending: true });
    if (ordersError) throw ordersError;

    const orderIds = (orders ?? []).map(row => row.id);
    const customerIds = [...new Set((orders ?? []).map(row => row.customer_id))];
    const [{ data: paymentRows, error: paymentError }, { data: customerRows, error: customerError }] = await Promise.all([
      orderIds.length ? db.from("payments").select("order_id,status,payment_provider,amount_cents,created_at").in("order_id", orderIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      customerIds.length ? db.from("profiles").select("id,full_name").in("id", customerIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (paymentError) throw paymentError;
    if (customerError) throw customerError;

    const { data: applications, error: applicationError } = await db.from("washer_applications")
      .select("user_id").eq("application_status", "approved").eq("screening_status", "clear")
      .eq("stripe_connect_status", "ready").eq("stripe_connect_details_submitted", true).eq("stripe_connect_payouts_enabled", true);
    if (applicationError) throw applicationError;
    const approvedIds = [...new Set((applications ?? []).map(row => row.user_id))];
    let providers: Array<{ id: string; name: string; services: string[]; zipCodes: string[] }> = [];
    if (approvedIds.length) {
      const [{ data: profiles, error: profilesError }, { data: services, error: servicesError }] = await Promise.all([
        db.from("profiles").select("id,full_name").in("id", approvedIds).eq("role", "provider"),
        db.from("provider_services").select("id,provider_id,display_name,service_id").in("provider_id", approvedIds).eq("active", true),
      ]);
      if (profilesError) throw profilesError;
      if (servicesError) throw servicesError;
      const serviceIds = (services ?? []).map(row => row.id);
      const { data: zipRows, error: zipError } = serviceIds.length
        ? await db.from("service_zips").select("provider_service_id,postal_code").in("provider_service_id", serviceIds)
        : { data: [], error: null };
      if (zipError) throw zipError;
      providers = (profiles ?? []).map(profile => {
        const providerServices = (services ?? []).filter(row => row.provider_id === profile.id);
        const ids = providerServices.map(row => row.id);
        return {
          id: profile.id,
          name: profile.full_name || "Approved washer",
          services: providerServices.map(row => row.display_name || row.service_id),
          zipCodes: [...new Set((zipRows ?? []).filter(row => ids.includes(row.provider_service_id)).map(row => row.postal_code))],
        };
      }).filter(provider => provider.services.length > 0);
    }

    const paymentByOrder = new Map<string, { status: string; payment_provider: string | null; amount_cents: number }>();
    for (const payment of paymentRows ?? []) {
      if (!paymentByOrder.has(payment.order_id) || payment.status === "succeeded") paymentByOrder.set(payment.order_id, payment);
    }
    const customerById = new Map((customerRows ?? []).map(row => [row.id, row.full_name]));
    const resultOrders = (orders ?? []).map(order => {
      const payment = paymentByOrder.get(order.id);
      return {
        ...order,
        pickup_window_start: order.requested_pickup_window_start ?? order.pickup_window_start,
        pickup_window_end: order.requested_pickup_window_end ?? order.pickup_window_end,
        customer_name: customerById.get(order.customer_id) || "Customer",
        payment_status: payment?.status ?? null,
        payment_provider: payment?.payment_provider ?? null,
        pickup_zip: pickupZip(order.pickup_address),
      };
    });
    return NextResponse.json({ orders: resultOrders, providers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load dispatch queue." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const body = await request.json().catch(() => null);
    const orderId = typeof body?.orderId === "string" ? body.orderId : "";
    const providerId = typeof body?.providerId === "string" ? body.providerId : "";
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuid.test(orderId) || !uuid.test(providerId)) return NextResponse.json({ error: "Select a valid order and washer." }, { status: 400 });

    const db = createAdminClient();
    const [{ data: order, error: orderError }, { data: paidPayment, error: paymentError }, { data: application, error: applicationError }, { data: provider, error: providerError }] = await Promise.all([
      db.from("orders").select("id,order_number,status,provider_id,pickup_address,minimum_washer_capacity_lbs,requires_bedding_support,requires_comforter_support").eq("id", orderId).maybeSingle(),
      db.from("payments").select("id").eq("order_id", orderId).eq("status", "succeeded").eq("payment_provider", "square").limit(1).maybeSingle(),
      db.from("washer_applications").select("user_id").eq("user_id", providerId).eq("application_status", "approved").eq("screening_status", "clear").eq("stripe_connect_status", "ready").eq("stripe_connect_details_submitted", true).eq("stripe_connect_payouts_enabled", true).maybeSingle(),
      db.from("profiles").select("id").eq("id", providerId).eq("role", "provider").maybeSingle(),
    ]);
    if (orderError || paymentError || applicationError || providerError) throw orderError || paymentError || applicationError || providerError;
    if (!order || order.status !== "placed" || order.provider_id) return NextResponse.json({ error: "This order is no longer available for assignment." }, { status: 409 });
    if (!paidPayment) return NextResponse.json({ error: "Only successfully paid Square orders can be dispatched." }, { status: 409 });
    if (!application || !provider) return NextResponse.json({ error: "The selected washer is not fully vetted, approved, and payout-ready." }, { status: 400 });

    const { data: services, error: servicesError } = await db.from("provider_services")
      .select("id,display_name,service_id").eq("provider_id", providerId).eq("active", true);
    if (servicesError) throw servicesError;
    const serviceIds = (services ?? []).map(row => row.id);
    const zip = pickupZip(order.pickup_address);
    if (!serviceIds.length || !zip) return NextResponse.json({ error: "The order or washer is missing an active service or valid pickup ZIP." }, { status: 409 });
    const { data: coverage, error: coverageError } = await db.from("service_zips")
      .select("provider_service_id").in("provider_service_id", serviceIds).eq("postal_code", zip).limit(1).maybeSingle();
    if (coverageError) throw coverageError;
    if (!coverage) return NextResponse.json({ error: "This washer does not have service coverage for the pickup ZIP." }, { status: 400 });

    if (order.minimum_washer_capacity_lbs || order.requires_bedding_support || order.requires_comforter_support) {
      const { data: equipment, error: equipmentError } = await db.from("washer_equipment")
        .select("capacity_lbs,supports_bedding,supports_comforters").eq("provider_id", providerId).eq("active", true);
      if (equipmentError) throw equipmentError;
      const suitable = (equipment ?? []).some(item =>
        (!order.minimum_washer_capacity_lbs || Number(item.capacity_lbs) >= Number(order.minimum_washer_capacity_lbs)) &&
        (!order.requires_bedding_support || item.supports_bedding) &&
        (!order.requires_comforter_support || item.supports_comforters)
      );
      if (!suitable) return NextResponse.json({ error: "The washer does not meet this order’s equipment requirements." }, { status: 400 });
    }

    const { data: updated, error: updateError } = await db.from("orders").update({
      provider_id: providerId, provider_service_id: coverage.provider_service_id, updated_at: new Date().toISOString(),
    }).eq("id", orderId).eq("status", "placed").is("provider_id", null).select("id,order_number").maybeSingle();
    if (updateError) throw updateError;
    if (!updated) return NextResponse.json({ error: "This order changed before assignment. Refresh and try again." }, { status: 409 });
    const { error: eventError } = await db.from("order_events").insert({
      order_id: orderId, actor_id: auth.user.id, event_type: "admin_provider_assigned",
      from_status: "placed", to_status: "placed",
      message: "Administrator assigned this paid order to an approved, payout-ready washer.",
      metadata: { provider_id: providerId, provider_service_id: coverage.provider_service_id },
    });
    if (eventError) console.error("WashMate dispatch audit event could not be recorded:", eventError.message);
    return NextResponse.json({ ok: true, orderNumber: updated.order_number, auditRecorded: !eventError });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Assignment failed." }, { status: 500 });
  }
}
