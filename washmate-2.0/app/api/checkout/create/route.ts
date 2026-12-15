import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
function normalizeUsState(value: unknown): string {
  const state = String(value ?? "").trim().toUpperCase();
  if (state === "MISSOURI" || state === "MO") return "MO";
  if (state === "KANSAS" || state === "KS") return "KS";
  return state;
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  let stage = "request_received";
  const fail = (message: string, status = 400) => {
    // Deliberately log only operational metadata: never log customer, address, notes,
    // Stripe secrets, checkout URLs, or raw provider error messages.
    console.error(JSON.stringify({ event: "washmate_checkout_failed", requestId, stage, failureCode: `${stage}_${status}`, status }));
    return NextResponse.json({ error: message, requestId }, { status });
  };
  try {
    const rawStripeSecretKey = process.env.STRIPE_SECRET_KEY;
    const stripeSecretKey = rawStripeSecretKey?.trim();
    const stripeMode = stripeSecretKey?.startsWith("sk_live_") ? "live" : stripeSecretKey?.startsWith("sk_test_") ? "test" : null;
    if (!stripeSecretKey || !stripeMode) {
      // Safe diagnostics only: never log the key, a prefix fragment, or any secret material.
      const keyState = !rawStripeSecretKey ? "missing" : !stripeSecretKey ? "empty_after_trim" :
        stripeSecretKey.startsWith("sk_test_") ? "test_prefix" :
        stripeSecretKey.startsWith("sk_live_") ? "live_prefix" : "unexpected_prefix";
      console.error(JSON.stringify({
        event: "washmate_stripe_config_invalid",
        requestId,
        keyState,
        rawLength: rawStripeSecretKey?.length ?? 0,
        trimmedLength: stripeSecretKey?.length ?? 0,
        hasOuterWhitespace: Boolean(rawStripeSecretKey && rawStripeSecretKey !== rawStripeSecretKey.trim()),
      }));
      return fail("Secure checkout is not configured. Please contact WashMate if this continues.", 503);
    }
    const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
    if (isPreviewHost && stripeMode !== "test") return fail("The WashMate preview accepts test-mode payments only. No charge was started.", 503);
    stage = "authentication";
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in or create a WashMate account before checkout.", 401);

    stage = "booking_validation";
    const admin = createAdminClient();
    const body = await request.json();
    const serviceType = String(body.serviceType ?? "");
    const bagCount = Number(body.bagCount);
    const bagFill = String(body.bagFill ?? "");
    const pickupDate = String(body.pickupDate ?? "");
    const pickupWindowStart = String(body.pickupWindowStart ?? "");
    const fulfillmentDelayAccepted = body.fulfillmentDelayAccepted === true;
    if (!fulfillmentDelayAccepted) return fail("Please acknowledge the launch-period fulfillment notice before checkout.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) || !["08:00", "10:00", "12:00", "14:00", "16:00"].includes(pickupWindowStart)) return fail("Choose a valid pickup date and available two-hour window.");
    if (!Number.isInteger(bagCount) || bagCount < 1 || bagCount > 20) return fail("Choose between 1 and 20 bags.");
    if (!["wash-fold", "mixed"].includes(serviceType)) return fail("This laundry type needs a custom quote before payment.");
    if (Boolean(body.includesBedding) || Boolean(body.includesComforter)) return fail("Bedding, bulky items, and comforters require a custom quote before payment. Please contact WashMate.");
    const contact = {
      firstName: String(body.contact?.firstName ?? "").trim().slice(0, 80),
      lastName: String(body.contact?.lastName ?? "").trim().slice(0, 80),
      email: String(body.contact?.email ?? "").trim().slice(0, 254),
      phone: String(body.contact?.phone ?? "").trim().slice(0, 40),
    };
    if (!contact.firstName || !contact.lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email) || !contact.phone) return fail("Please provide a valid name, email, and phone number.");

    const stateInput = String(body.pickup?.state ?? "").trim();
    const stateCode = normalizeUsState(stateInput);
    const pickup = {
      address: String(body.pickup?.address ?? "").trim().slice(0, 180),
      unit: String(body.pickup?.unit ?? "").trim().slice(0, 80),
      city: String(body.pickup?.city ?? "").trim().slice(0, 100),
      state: stateInput.slice(0, 80),
      stateCode: stateCode.slice(0, 2),
      zip: String(body.pickup?.zip ?? "").trim().slice(0, 10),
      county: "",
    };
    if (!pickup.address || !pickup.city || !pickup.state || !/^\d{5}$/.test(pickup.zip)) return fail("Please complete the pickup address.");
    if (!["MO", "KS"].includes(pickup.stateCode)) return fail("Please enter Missouri (MO) or Kansas (KS) as your state.");

    stage = "address_verification";
    const fullAddress = [pickup.address, pickup.unit, pickup.city, pickup.state, pickup.zip, "USA"].filter(Boolean).join(", ");
    const geocodeResponse = await fetch(`https://photon.komoot.io/api/?${new URLSearchParams({ q: fullAddress, countrycode: "us", limit: "1", lang: "en" })}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!geocodeResponse.ok) return fail("We couldn't verify this pickup address right now. Please try again in a moment.", 503);
    const geocodeData = await geocodeResponse.json();
    const match = geocodeData.features?.[0];
    const properties = match?.properties ?? {};
    // Photon supplies a full state name; statecode is retained as a defensive fallback.
    const matchedState = normalizeUsState(properties.state ?? properties.statecode);
    pickup.county = String(properties.county ?? "").trim();
    if (!match || matchedState !== pickup.stateCode || !pickup.county) return fail("We couldn't confirm this address within the Kansas City service area. Please check the street, city, state, and ZIP code.");

    const allowed = pickup.stateCode === "MO"
      ? ["bates", "caldwell", "cass", "clay", "clinton", "jackson", "lafayette", "platte", "ray"]
      : ["johnson", "leavenworth", "linn", "miami", "wyandotte"];
    const normalizedCounty = pickup.county.toLowerCase().replace(/\s+county$/i, "").trim();
    if (!allowed.includes(normalizedCounty)) return fail(`${pickup.county}, ${pickup.stateCode} is outside WashMate’s current Kansas City service area.`);

    stage = "order_creation";
    const [lon, lat] = match.geometry?.coordinates ?? [];
    const validCoordinates = Number.isFinite(lat) && Number.isFinite(lon) && lat >= 35 && lat <= 42 && lon >= -97 && lon <= -93;
    const { data: orderRows, error: orderError } = await admin.rpc("wm_create_checkout_order_with_pickup", {
      p_customer_id: user.id,
      p_service_type: serviceType, p_bag_count: bagCount, p_bag_fill: bagFill, p_contact: contact,
      p_pickup_address: pickup, p_estimated_latitude: validCoordinates ? lat : null,
      p_estimated_longitude: validCoordinates ? lon : null,
      p_pickup_notes: String(body.pickupNotes ?? "").slice(0, 2000),
      p_laundry_notes: [String(body.laundryNotes ?? "").slice(0, 1600), "Customer acknowledged WashMate launch-period delay notice and 14-calendar-day maximum completion terms (notice version 2026-12-15)."].filter(Boolean).join("\n\n"),
      p_includes_bedding: Boolean(body.includesBedding), p_includes_comforter: Boolean(body.includesComforter),
      p_pickup_date: pickupDate, p_window_start: pickupWindowStart,
    });
    if (orderError || !orderRows?.length) return fail(orderError?.message ?? "We could not create your order. Please review your details.", 400);

    const order = orderRows[0] as { order_id: string; payment_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number };
    const releaseCreatedOrder = async () => {
      try {
        await Promise.all([
          admin.rpc("wm_release_pickup_window_hold", { p_order_id: order.order_id }),
          admin.from("payments").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", order.payment_id).eq("status", "pending"),
          admin.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", order.order_id).eq("status", "pending_payment"),
        ]);
      } catch {
        // The reservation also expires automatically after 30 minutes.
      }
    };
    // Mark this newly created payment as Stripe-owned before attaching its
    // Checkout Session. Historical Square payments remain unchanged.
    const { data: providerPayment, error: providerUpdateError } = await admin.from("payments").update({
      payment_provider: "stripe",
      updated_at: new Date().toISOString(),
    }).eq("id", order.payment_id).eq("customer_id", user.id).eq("status", "pending").select("id").maybeSingle();
    if (providerUpdateError || !providerPayment) {
      await releaseCreatedOrder();
      return fail("We could not prepare your secure payment record. Please try again.", 500);
    }

    stage = "stripe_session_creation";
    const stripe = new Stripe(stripeSecretKey);
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const laundryCents = Math.max(2500, Math.round(Number(order.estimated_weight_lbs) * 189));
    const amountCents = Number(order.amount_cents);
    const distanceCents = amountCents - laundryCents;
    // WashMate's 2% platform fee is calculated on the laundry-service amount
    // before tax. It is a separate customer-facing line item and does not
    // reduce the washer/provider's agreed service payout.
    const platformFeeCents = Math.round(laundryCents * 0.02);
    if (!Number.isSafeInteger(amountCents) || !Number.isSafeInteger(laundryCents) || laundryCents < 1 || !Number.isSafeInteger(distanceCents) || distanceCents < 1 || !Number.isSafeInteger(platformFeeCents) || platformFeeCents < 0) {
      await releaseCreatedOrder();
      return fail("The saved order estimate could not be verified. Please review your booking and try again.", 500);
    }
    const mobileReturn = body.platform === "mobile";
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create({
      mode: "payment", customer_email: contact.email, billing_address_collection: "required",
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      automatic_tax: { enabled: true }, phone_number_collection: { enabled: true },
      line_items: [
        { quantity: 1, price_data: { currency: "usd", unit_amount: laundryCents, tax_behavior: "exclusive", product_data: { name: "WashMate wash & fold", description: `${order.estimated_weight_lbs} estimated lb · ${bagCount} bag(s) · final weight may be confirmed after pickup` } } },
        { quantity: 1, price_data: { currency: "usd", unit_amount: distanceCents, tax_behavior: "exclusive", product_data: { name: "Pickup & delivery distance fee", description: "Starting estimate for the selected service area" } } },
        { quantity: 1, price_data: { currency: "usd", unit_amount: platformFeeCents, tax_behavior: "exclusive", product_data: { name: "WashMate service fee (2%)", description: "2% of the laundry service amount, calculated before tax" } } },
      ],
      metadata: { order_id: order.order_id, payment_id: order.payment_id, order_number: String(order.order_number), customer_id: user.id, pickup_date: pickupDate, pickup_window_start: pickupWindowStart },
      payment_intent_data: { metadata: { order_id: order.order_id, payment_id: order.payment_id, order_number: String(order.order_number), customer_id: user.id, pickup_date: pickupDate, pickup_window_start: pickupWindowStart } },
      success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}${mobileReturn ? "&platform=mobile" : ""}`,
      cancel_url: `${baseUrl}/book?checkout=cancelled${mobileReturn ? "&platform=mobile" : ""}`,
      }, { idempotencyKey: `washmate-checkout-${order.order_id}` });
    } catch (error) {
      await releaseCreatedOrder();
      throw error;
    }
    stage = "checkout_session_attachment";
    const { error: attachError } = await admin.rpc("wm_attach_checkout_session", { p_order_id: order.order_id, p_session_id: session.id, p_customer_id: user.id });
    if (attachError) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      await releaseCreatedOrder();
      return fail("Your secure checkout could not be linked to the order. No payment was taken.", 500);
    }
    if (!session.url) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      await releaseCreatedOrder();
      return fail("Stripe did not return a checkout link. Please try again.", 502);
    }
    return NextResponse.json({ url: session.url, orderNumber: order.order_number });
  } catch (error) {
    // Keep raw provider/DB errors out of logs; the error class is enough to correlate
    // operational failures with the request ID and current checkout stage.
    console.error(JSON.stringify({
      event: "washmate_checkout_unhandled_error",
      requestId,
      stage,
      errorType: error instanceof Error ? error.name : "UnknownError",
    }));
    return NextResponse.json({ error: "We could not start secure checkout. Please try again or contact WashMate.", requestId }, { status: 500 });
  }
}
