import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureServerAnalyticsEvent } from "@/lib/posthog-server";

export const runtime = "nodejs";
const US_STATE_CODES: Record<string, string> = {
  ALABAMA:"AL",AL:"AL",ALASKA:"AK",AK:"AK",ARIZONA:"AZ",AZ:"AZ",ARKANSAS:"AR",AR:"AR",
  CALIFORNIA:"CA",CA:"CA",COLORADO:"CO",CO:"CO",CONNECTICUT:"CT",CT:"CT",DELAWARE:"DE",DE:"DE",
  FLORIDA:"FL",FL:"FL",GEORGIA:"GA",GA:"GA",HAWAII:"HI",HI:"HI",IDAHO:"ID",ID:"ID",
  ILLINOIS:"IL",IL:"IL",INDIANA:"IN",IN:"IN",IOWA:"IA",IA:"IA",KANSAS:"KS",KS:"KS",
  KENTUCKY:"KY",KY:"KY",LOUISIANA:"LA",LA:"LA",MAINE:"ME",ME:"ME",MARYLAND:"MD",MD:"MD",
  MASSACHUSETTS:"MA",MA:"MA",MICHIGAN:"MI",MI:"MI",MINNESOTA:"MN",MN:"MN",MISSISSIPPI:"MS",MS:"MS",
  MISSOURI:"MO",MO:"MO",MONTANA:"MT",MT:"MT",NEBRASKA:"NE",NE:"NE",NEVADA:"NV",NV:"NV",
  "NEW HAMPSHIRE":"NH",NH:"NH","NEW JERSEY":"NJ",NJ:"NJ","NEW MEXICO":"NM",NM:"NM",
  "NEW YORK":"NY",NY:"NY","NORTH CAROLINA":"NC",NC:"NC","NORTH DAKOTA":"ND",ND:"ND",
  OHIO:"OH",OH:"OH",OKLAHOMA:"OK",OK:"OK",OREGON:"OR",OR:"OR",PENNSYLVANIA:"PA",PA:"PA",
  "RHODE ISLAND":"RI",RI:"RI","SOUTH CAROLINA":"SC",SC:"SC","SOUTH DAKOTA":"SD",SD:"SD",
  TENNESSEE:"TN",TN:"TN",TEXAS:"TX",TX:"TX",UTAH:"UT",UT:"UT",VERMONT:"VT",VT:"VT",
  VIRGINIA:"VA",VA:"VA",WASHINGTON:"WA",WA:"WA","WEST VIRGINIA":"WV",WV:"WV",
  WISCONSIN:"WI",WI:"WI",WYOMING:"WY",WY:"WY","DISTRICT OF COLUMBIA":"DC",DC:"DC",
};
function normalizeUsState(value: unknown): string {
  const state = String(value ?? "").trim().toUpperCase();
  return US_STATE_CODES[state] ?? state;
}

const DEFAULT_SERVICE_AREA_COUNTIES = [
  "MO:Bates","MO:Caldwell","MO:Cass","MO:Clay","MO:Clinton","MO:Jackson","MO:Lafayette","MO:Platte","MO:Ray",
  "KS:Johnson","KS:Leavenworth","KS:Linn","KS:Miami","KS:Wyandotte",
];

function configuredServiceAreaCounties(): Set<string> {
  const configured = process.env.WASHMATE_SERVICE_AREA_COUNTIES;
  const entries = configured === undefined ? DEFAULT_SERVICE_AREA_COUNTIES : configured.split(",");
  return new Set(entries.map((entry) => {
    const [state, ...countyParts] = entry.split(":");
    const county = countyParts.join(":").trim().toLowerCase().replace(/\s+county$/i, "");
    return `${normalizeUsState(state)}:${county}`;
  }).filter((entry) => /^[A-Z]{2}:.+$/.test(entry)));
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const analyticsSessionHeader = request.headers.get("x-posthog-session-id")?.trim() ?? "";
  const analyticsSessionId = /^[A-Za-z0-9_-]{8,128}$/.test(analyticsSessionHeader) ? analyticsSessionHeader : undefined;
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
    if (!pickup.address || !pickup.city || !pickup.state || !/^[A-Z]{2}$/.test(pickup.stateCode) || !/^\d{5}$/.test(pickup.zip)) return fail("Please enter a complete U.S. pickup address, including a valid two-letter state or full state name.");

    stage = "address_verification";
    const fullAddress = [pickup.address, pickup.unit, pickup.city, pickup.state, pickup.zip, "USA"].filter(Boolean).join(", ");
    type GeocodeMatch = { properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } };
    let match: GeocodeMatch | null = null;
    // Try Photon first, then Nominatim if the primary geocoder is unavailable.
    // A timeout prevents the customer checkout from appearing to hang indefinitely.
    try {
      const photonResponse = await fetch(`https://photon.komoot.io/api/?${new URLSearchParams({ q: fullAddress, countrycode: "us", limit: "1", lang: "en" })}`, {
        headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(8000),
      });
      if (photonResponse.ok) {
        const photonData = await photonResponse.json();
        match = photonData.features?.[0] ?? null;
      }
    } catch {
      // Fall through to the independent backup geocoder.
    }
    if (!match) {
      try {
        const fallbackUrl = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: fullAddress, format: "jsonv2", addressdetails: "1", limit: "1", countrycodes: "us" })}`;
        const fallbackResponse = await fetch(fallbackUrl, {
          headers: { Accept: "application/json", "User-Agent": "WashMate/2.0 (washmate56@gmail.com)" },
          cache: "no-store", signal: AbortSignal.timeout(8000),
        });
        if (fallbackResponse.ok) {
          const fallbackResults = await fallbackResponse.json();
          const fallback = Array.isArray(fallbackResults) ? fallbackResults[0] : null;
          if (fallback?.address) {
            match = {
              properties: { state: fallback.address.state, county: fallback.address.county },
              geometry: { coordinates: [Number(fallback.lon), Number(fallback.lat)] },
            };
          }
        }
      } catch {
        // Both providers may be temporarily unreachable; return a clear retry message below.
      }
    }
    if (!match) return fail("We couldn't verify this pickup address right now. Please try again in a moment.", 503);
    const properties = match.properties ?? {};
    // Geocoders supply a full state name; statecode is retained as a defensive fallback.
    const matchedState = normalizeUsState(properties.state ?? properties.statecode);
    pickup.county = String(properties.county ?? "").trim();
    if (matchedState !== pickup.stateCode || !pickup.county) return fail("We couldn't verify this U.S. pickup address. Please check the street, city, state, and ZIP code.");

    const normalizedCounty = pickup.county.toLowerCase().replace(/\s+county$/i, "").trim();
    const serviceAreaKey = `${pickup.stateCode}:${normalizedCounty}`;
    if (!configuredServiceAreaCounties().has(serviceAreaKey)) {
      return fail(`${pickup.county}, ${pickup.stateCode} is not an active WashMate service area yet. You can still create an account; paid bookings open as local washer coverage becomes available.`);
    }

    stage = "order_creation";
    const [lon, lat] = match.geometry?.coordinates ?? [];
    const validCoordinates = Number.isFinite(lat) && Number.isFinite(lon) && lat >= 17 && lat <= 72 && lon >= -180 && lon <= -60;
    const { data: orderRows, error: orderError } = await admin.rpc("wm_create_checkout_order", {
      p_customer_id: user.id,
      p_service_type: serviceType, p_bag_count: bagCount, p_bag_fill: bagFill, p_contact: contact,
      p_pickup_address: pickup, p_estimated_latitude: validCoordinates ? lat : null,
      p_estimated_longitude: validCoordinates ? lon : null,
      p_pickup_notes: String(body.pickupNotes ?? "").slice(0, 2000),
      p_laundry_notes: String(body.laundryNotes ?? "").slice(0, 2000),
      p_includes_bedding: Boolean(body.includesBedding), p_includes_comforter: Boolean(body.includesComforter),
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
    // Apply the member discount server-side. It reduces only the laundry
    // service line; pickup/delivery fees and Stripe-calculated taxes are excluded.
    let checkoutLaundryCents = Math.max(2500, Math.round(Number(order.estimated_weight_lbs) * 189));
    const { data: membership, error: membershipLookupError } = await admin.from("customer_memberships")
      .select("status,current_period_end,discount_percent")
      .eq("customer_id", user.id).maybeSingle();
    if (membershipLookupError) {
      await releaseCreatedOrder();
      return fail("We couldn't verify your membership discount. Please try again.", 503);
    }
    const membershipInGoodStanding = membership &&
      ["active", "trialing"].includes(membership.status) &&
      (!membership.current_period_end || new Date(membership.current_period_end).getTime() > Date.now());
    const discountPercent = membershipInGoodStanding ? 10 : 0;
    const discountCents = discountPercent ? Math.round(checkoutLaundryCents * discountPercent / 100) : 0;
    checkoutLaundryCents -= discountCents;
    const discountedOrderTotal = Number(order.amount_cents) - discountCents;
    if (discountCents > 0) {
      const [orderUpdate, paymentUpdate] = await Promise.all([
        admin.from("orders").update({
          subtotal_cents: checkoutLaundryCents,
          total_cents: discountedOrderTotal,
          membership_discount_cents: discountCents,
          membership_discount_percent: 10,
          updated_at: new Date().toISOString(),
        }).eq("id", order.order_id).eq("customer_id", user.id),
        admin.from("payments").update({
          amount_cents: discountedOrderTotal,
          updated_at: new Date().toISOString(),
        }).eq("id", order.payment_id).eq("customer_id", user.id).eq("status", "pending"),
      ]);
      if (orderUpdate.error || paymentUpdate.error) {
        await releaseCreatedOrder();
        return fail("We couldn't apply your membership discount safely. Please try again.", 500);
      }
      order.amount_cents = discountedOrderTotal;
    }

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
    const laundryCents = checkoutLaundryCents;
    const amountCents = Number(order.amount_cents);
    const distanceCents = amountCents - laundryCents;
    if (!Number.isSafeInteger(amountCents) || !Number.isSafeInteger(laundryCents) || laundryCents < 1 || !Number.isSafeInteger(distanceCents) || distanceCents < 1) {
      await releaseCreatedOrder();
      return fail("The saved order estimate could not be verified. Please review your booking and try again.", 500);
    }
    const mobileReturn = body.platform === "mobile";
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create({
      mode: "payment", customer_email: contact.email, billing_address_collection: "required",
      metadata: {
        order_id: order.order_id,
        payment_id: order.payment_id,
        customer_id: user.id,
        posthog_session_id: analyticsSessionId ?? "",
        membership_discount_percent: discountPercent ? "10" : "0",
        membership_discount_cents: String(discountCents),
      },
      custom_text: { submit: { message: "After payment, choose your preferred and second-choice two-hour pickup windows from dates within the next 7 days (Central Time). One-time bookings cannot be scheduled farther ahead; ongoing future pickups require a recurring plan (weekly, every two weeks, or monthly). Recurring plans are not yet enabled—contact WashMate if you need help with a future date." } },
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      automatic_tax: { enabled: true }, phone_number_collection: { enabled: true },
      line_items: [
        { quantity: 1, price_data: { currency: "usd", unit_amount: laundryCents, tax_behavior: "exclusive", product_data: { name: "WashMate wash & fold", description: `${order.estimated_weight_lbs} estimated lb · ${bagCount} bag(s) · final weight may be confirmed after pickup` } } },
        { quantity: 1, price_data: { currency: "usd", unit_amount: distanceCents, tax_behavior: "exclusive", product_data: { name: "Pickup & delivery distance fee", description: "Starting estimate for the selected service area" } } },
      ],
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
    await captureServerAnalyticsEvent("checkout_started", user.id, {
      $insert_id: "washmate-checkout-" + session.id,
      $session_id: analyticsSessionId,
      service_type: serviceType,
      bag_count: bagCount,
      app_environment: process.env.NEXT_PUBLIC_APP_ENV ?? "unknown",
    });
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
