import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  try {
    if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_SECRET_KEY.startsWith("sk_test_")) {
      return jsonError("Secure test checkout is not configured yet. Please try again later.", 503);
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

    const pickup = {
      address: String(body.pickup?.address ?? "").trim().slice(0, 180),
      unit: String(body.pickup?.unit ?? "").trim().slice(0, 80),
      city: String(body.pickup?.city ?? "").trim().slice(0, 100),
      state: String(body.pickup?.state ?? "").trim().slice(0, 80),
      stateCode: String(body.pickup?.stateCode ?? "").trim().toUpperCase().slice(0, 2),
      zip: String(body.pickup?.zip ?? "").trim().slice(0, 10),
      county: String(body.pickup?.county ?? "").trim().slice(0, 100),
    };
    if (!pickup.address || !pickup.city || !pickup.state || !/^\d{5}$/.test(pickup.zip)) return jsonError("Please complete the pickup address.");
    const allowed = pickup.stateCode === "MO"
      ? ["bates","caldwell","cass","clay","clinton","jackson","lafayette","platte","ray"]
      : pickup.stateCode === "KS" ? ["johnson","leavenworth","linn","miami","wyandotte"] : [];
    const normalizedCounty = pickup.county.toLowerCase().replace(/\s+county$/i, "").trim();
    if (!allowed.includes(normalizedCounty)) return jsonError("Please select a verified address suggestion inside WashMate’s 14-county Kansas City service area.");

    const lat = Number(body.coordinates?.lat);
    const lon = Number(body.coordinates?.lon);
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
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const laundryCents = Math.max(2500, Math.round(Number(order.estimated_weight_lbs) * 189));
    const distanceCents = order.amount_cents - laundryCents;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: contact.email,
      billing_address_collection: "required",
      automatic_tax: { enabled: true },
      phone_number_collection: { enabled: true },
      line_items: [
        { quantity: 1, price_data: { currency: "usd", unit_amount: laundryCents, tax_behavior: "exclusive", product_data: { name: "WashMate wash & fold", description: `${order.estimated_weight_lbs} estimated lb · ${bagCount} bag(s) · final weight may be confirmed after pickup` } } },
        { quantity: 1, price_data: { currency: "usd", unit_amount: distanceCents, tax_behavior: "exclusive", product_data: { name: "Pickup & delivery distance fee", description: "Starting estimate for the selected service area" } } },
      ],
      metadata: { order_id: order.order_id, payment_id: order.payment_id, order_number: String(order.order_number), customer_id: user.id },
      payment_intent_data: { metadata: { order_id: order.order_id, payment_id: order.payment_id, order_number: String(order.order_number), customer_id: user.id } },
      success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/book?checkout=cancelled`,
    }, { idempotencyKey: `washmate-checkout-${order.order_id}` });

    const { error: attachError } = await supabase.rpc("wm_attach_checkout_session", {
      p_order_id: order.order_id,
      p_session_id: session.id,
    });
    if (attachError) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      return jsonError("Your secure checkout could not be linked to the order. No payment was taken.", 500);
    }
    if (!session.url) return jsonError("Stripe did not return a checkout link. Please try again.", 502);
    return NextResponse.json({ url: session.url, orderNumber: order.order_number });
  } catch (error) {
    console.error("WashMate checkout creation failed", error);
    return jsonError("We could not start secure checkout. Please try again or contact WashMate.", 500);
  }
}
