import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function milesBetween(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3958.7613 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET(request: Request) {
  const { user, error: authError } = await createRequestClient(request);
  if (authError || !user) return NextResponse.json({ error: "Sign in to view available orders." }, { status: 401 });

  const db = createAdminClient();
  const [{ data: profile }, { data: broadcasts, error: broadcastError }, { data: locations }] = await Promise.all([
    db.from("profiles").select("role").eq("id", user.id).maybeSingle(),
    db.from("washer_order_broadcasts")
      .select("id,order_id,pickup_zip,service_type,estimated_weight_lbs,estimated_bag_count,requested_pickup_window_start,requested_pickup_window_end")
      .eq("washer_id", user.id).is("claimed_at", null).order("created_at", { ascending: false }).limit(50),
    db.from("provider_service_locations").select("latitude,longitude")
      .eq("provider_id", user.id).eq("active", true),
  ]);

  if (profile?.role !== "provider") return NextResponse.json({ error: "Approved washer access is required." }, { status: 403 });
  if (broadcastError) return NextResponse.json({ error: "Available orders could not be loaded." }, { status: 500 });

  const orderIds = (broadcasts ?? []).map((row) => row.order_id);
  if (!orderIds.length) return NextResponse.json({ orders: [], distanceAvailable: Boolean(locations?.some((x) => x.latitude != null && x.longitude != null)) });

  const [{ data: orders, error: orderError }, { data: payments, error: paymentError }] = await Promise.all([
    db.from("orders")
      .select("id,status,provider_id,is_test,total_cents,subtotal_cents,distance_fee_cents,washer_share_cents,tip_cents,pickup_latitude,pickup_longitude")
      .in("id", orderIds),
    db.from("payments")
      .select("order_id,status,payment_provider,provider_id,is_test")
      .in("order_id", orderIds),
  ]);
  if (orderError || paymentError) return NextResponse.json({ error: "Paid order details could not be loaded." }, { status: 500 });

  const validLocations = (locations ?? []).filter(
    (location) => Number.isFinite(location.latitude) && Number.isFinite(location.longitude),
  ) as Array<{ latitude: number; longitude: number }>;
  const orderById = new Map((orders ?? []).map((order) => [order.id, order]));
  const paymentByOrderId = new Map((payments ?? []).map((payment) => [payment.order_id, payment]));
  const available = (broadcasts ?? []).filter((broadcast) => {
    const order = orderById.get(broadcast.order_id);
    const payment = paymentByOrderId.get(broadcast.order_id);
    return Boolean(order && payment
      && order.status === "pickup_scheduled" && order.provider_id === null
      && payment.status === "succeeded" && payment.payment_provider === "stripe"
      && payment.provider_id === null
      && Boolean(payment.is_test) === Boolean(order.is_test));
  }).map((broadcast) => {
    const order = orderById.get(broadcast.order_id);
    const hasPickup = Number.isFinite(order?.pickup_latitude) && Number.isFinite(order?.pickup_longitude);
    const distanceMiles = hasPickup && validLocations.length
      ? Math.min(...validLocations.map((location) => milesBetween(
          location.latitude, location.longitude, order!.pickup_latitude!, order!.pickup_longitude!,
        )))
      : null;
    return {
      ...broadcast,
      orderTotalCents: order?.total_cents ?? null,
      washerPayoutCents: order
        ? Math.max(0, order.washer_share_cents ?? 0) + Math.max(0, order.tip_cents ?? 0)
        : null,
      distanceMiles: distanceMiles === null ? null : Math.round(distanceMiles * 10) / 10,
    };
  });

  return NextResponse.json({
    orders: available,
    distanceAvailable: validLocations.length > 0,
  });
}
