import { NextResponse } from "next/server";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { squareConfig, squareRequest } from "@/lib/square";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  try {
    const square = squareConfig();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonError("Secure checkout is not configured. Please contact WashMate if this continues.", 503);
    }

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return jsonError("Please sign in or create a WashMate account before checkout.", 401);

    const body = await request.json();
    const serviceType = String(body.serviceType ?? "");
    const bagCount = Number(body.bagCount);
    const bagFill = String(body.bagFill ?? "");
    if (!Number.isInteger(bagCount) || bagCount < 1 || bagCount > 20) return jsonError("Choose between 1 and 20 bags.");
    if (!["wash-fold", "mixed"].includes(serviceType)) return jsonError("This laundry type needs a custom quote before payment.");

    const contact = {
      firstName: String(body.contact?.firstName ?? "").trim().slice(0, 80),
      lastName: String(body.contact?.lastName ?? "").trim().slice(0, 80),
      email: String(body.contact?.email ?? "").trim().slice(0, 254),
      phone: String(body.contact?.phone ?? "").trim().slice(0, 40),
    };
    if (!contact.firstName || !contact.lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email) || !contact.phone) {
      return jsonError("Please provide a valid name, email, and phone number.");
    }

    const stateInput = String(body.pickup?.state ?? "").trim();
    const normalizedState = stateInput.toUpperCase();
    const stateCode = normalizedState === "MISSOURI" ? "MO" : normalizedState === "KANSAS" ? "KS" : normalizedState;
    const pickup = {
      address: String(body.pickup?.address ?? "").trim().slice(0, 180),
      unit: String(body.pickup?.unit ?? "").trim().slice(0, 80),
      city: String(body.pickup?.city ?? "").trim().slice(0, 100),
      state: stateInput.slice(0, 80),
      stateCode: stateCode.slice(0, 2),
      zip: String(body.pickup?.zip ?? "").trim().slice(0, 10),
      county: "",
    };
    if (!pickup.address || !pickup.city || !pickup.state || !/^\d{5}$/.test(pickup.zip)) return jsonError("Please complete the pickup address.");
    if (!["MO", "KS"].includes(pickup.stateCode)) return jsonError("Please enter Missouri (MO) or Kansas (KS) as your state.");

    const fullAddress = [pickup.address, pickup.unit, pickup.city, pickup.state, pickup.zip, "USA"].filter(Boolean).join(", ");
    const geocodeResponse = await fetch(`https://photon.komoot.io/api/?${new URLSearchParams({ q: fullAddress, countrycode: "us", limit: "1", lang: "en" })}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!geocodeResponse.ok) return jsonError("We couldn't verify this pickup address right now. Please try again in a moment.", 503);
    const geocodeData = await geocodeResponse.json();
    const match = geocodeData.features?.[0];
    const properties = match?.properties ?? {};
    const matchedState = String(properties.statecode ?? "").toUpperCase();
    pickup.county = String(properties.county ?? "").trim();
    if (!match || matchedState !== pickup.stateCode || !pickup.county) {
      return jsonError("We couldn't confirm this address within the Kansas City service area. Please check the street, city, state, and ZIP code.");
    }

    const allowed = pickup.stateCode === "MO"
      ? ["bates","caldwell","cass","clay","clinton","jackson","lafayette","platte","ray"]
      : ["johnson","leavenworth","linn","miami","wyandotte"];
    const normalizedCounty = pickup.county.toLowerCase().replace(/\s+county$/i, "").trim();
    if (!allowed.includes(normalizedCounty)) return jsonError(`${pickup.county}, ${pickup.stateCode} is outside WashMate’s current Kansas City service area.`);

    const [lon, lat] = match.geometry?.coordinates ?? [];
    const validCoordinates = Number.isFinite(lat) && Number.isFinite(lon) && lat >= 35 && lat <= 42 && lon >= -97 && lon <= -93;
    const { data: orderRows, error: orderError } = await supabase.rpc("wm_create_checkout_order", {
      p_service_type: serviceType,
      p_bag_count: bagCount,
      p_bag_fill: bagFill,
      p_contact: contact,
      p_pickup_address: pickup,
      p_estimated_latitude: validCoordinates ? lat : null,
      p_estimated_longitude: validCoordinates ? lon : null,
      p_pickup_notes: String(body.pickupNotes ?? "").slice(0, 2000),
      p_laundry_notes: String(body.laundryNotes ?? "").slice(0, 2000),
      p_includes_bedding: Boolean(body.includesBedding),
      p_includes_comforter: Boolean(body.includesComforter),
    });
    if (orderError || !orderRows?.length) {
      return jsonError(orderError?.message ?? "We could not create your order. Please review your details.", 400);
    }

    const order = orderRows[0] as { order_id: string; payment_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number };
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const paymentLinkResponse = await squareRequest<{
      payment_link?: { id?: string; url?: string; order_id?: string };
      related_resources?: { orders?: Array<{ id?: string }> };
    }>("/v2/online-checkout/payment-links", {
      method: "POST",
      body: JSON.stringify({
        idempotency_key: `wm-${order.order_id}`,
        order: {
          location_id: square.locationId,
          reference_id: order.order_id,
          line_items: [{
            name: "WashMate wash & fold pickup and delivery",
            quantity: "1",
            base_price_money: { amount: order.amount_cents, currency: "USD" },
            note: `${order.estimated_weight_lbs} estimated lb · ${bagCount} bag(s) · ${serviceType}`,
          }],
        },
        checkout_options: {
          redirect_url: `${baseUrl}/checkout/success?order_id=${encodeURIComponent(order.order_id)}`,
          ask_for_shipping_address: false,
        },
        payment_note: `WashMate order #${order.order_number}`,
      }),
    });
    const paymentLink = paymentLinkResponse.payment_link;
    const squareOrderId = paymentLink?.order_id ?? paymentLinkResponse.related_resources?.orders?.[0]?.id;
    if (!paymentLink?.id || !paymentLink.url || !squareOrderId) {
      return jsonError("Square did not return a complete checkout link. Please try again.", 502);
    }

    const admin = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: attachError } = await admin.from("payments").update({
      square_order_id: squareOrderId,
      square_payment_link_id: paymentLink.id,
      square_payment_link_url: paymentLink.url,
      updated_at: new Date().toISOString(),
    }).eq("id", order.payment_id).eq("order_id", order.order_id);
    if (attachError) {
      console.error("Could not attach Square payment link", attachError);
      return jsonError("Your secure checkout could not be linked to the order. Please contact WashMate before trying again.", 500);
    }
    return NextResponse.json({ url: paymentLink.url, orderNumber: order.order_number });
    if (!session.url) return jsonError("Stripe did not return a checkout link. Please try again.", 502);
    return NextResponse.json({ url: session.url, orderNumber: order.order_number });
  } catch (error) {
    console.error("WashMate checkout creation failed", error);
    return jsonError("We could not start secure checkout. Please try again or contact WashMate.", 500);
  }
}
