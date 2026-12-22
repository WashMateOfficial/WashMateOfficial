import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function normalizeUsState(value: unknown): string {
  const state = String(value ?? "").trim().toUpperCase();
  if (state === "MISSOURI" || state === "MO") return "MO";
  if (state === "KANSAS" || state === "KS") return "KS";
  return state;
}

type GeocodedPickup = {
  properties: { state?: string; statecode?: string; county?: string };
  coordinates: [number, number];
};

async function geocodePickupAddress(fullAddress: string): Promise<GeocodedPickup | null> {
  const photonUrl = new URL("https://photon.komoot.io/api/");
  photonUrl.search = new URLSearchParams({ q: fullAddress, countrycode: "us", limit: "1", lang: "en" }).toString();

  try {
    const response = await fetch(photonUrl, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const data = await response.json();
      const match = data.features?.[0];
      const coordinates = match?.geometry?.coordinates;
      if (match?.properties && Array.isArray(coordinates) && coordinates.length >= 2) {
        return {
          properties: match.properties,
          coordinates: [Number(coordinates[0]), Number(coordinates[1])],
        };
      }
    }
  } catch {
    // Try the independent OpenStreetMap Nominatim endpoint below.
  }

  try {
    const nominatimUrl = new URL("https://nominatim.openstreetmap.org/search");
    nominatimUrl.search = new URLSearchParams({
      q: fullAddress,
      format: "jsonv2",
      addressdetails: "1",
      limit: "1",
      countrycodes: "us",
    }).toString();
    const response = await fetch(nominatimUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "WashMate/1.0 (washmate56@gmail.com)",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const results = await response.json();
    const match = results?.[0];
    if (!match?.address || !match?.lon || !match?.lat) return null;
    return {
      properties: {
        state: match.address.state,
        county: match.address.county,
      },
      coordinates: [Number(match.lon), Number(match.lat)],
    };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const fail = (message: string, status = 400) =>
    NextResponse.json({ error: message, requestId }, { status });
  try {
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in or create a WashMate account before checkout.", 401);

    const appId = process.env.SQUARE_APPLICATION_ID;
    const encryptionKey = process.env.SQUARE_TOKEN_ENCRYPTION_KEY;
    const environment = process.env.SQUARE_ENVIRONMENT === "production" ? "production" : "sandbox";
    const host = new URL(request.url).hostname;
    if (!appId || !encryptionKey || !process.env.SQUARE_APPLICATION_SECRET || !process.env.SQUARE_OAUTH_REDIRECT_URL) {
      return fail("Square checkout is not configured yet. Please contact WashMate.", 503);
    }
    if (host === "washmate-2-0-preview-tpt9.onrender.com" && environment !== "sandbox") {
      return fail("The WashMate preview accepts Sandbox payments only. No charge was started.", 503);
    }
    if (environment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") {
      return fail("Live Square checkout is disabled until tax setup and production acceptance testing are complete.", 503);
    }

    const body = await request.json();
    const serviceType = String(body.serviceType ?? "");
    const bagCount = Number(body.bagCount);
    const bagFill = String(body.bagFill ?? "");
    const pickupDate = String(body.pickupDate ?? "");
    const pickupWindowStart = String(body.pickupWindowStart ?? "");
    if (body.fulfillmentDelayAccepted !== true) return fail("Please acknowledge the launch-period fulfillment notice before checkout.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) || !["08:00", "10:00", "12:00", "14:00", "16:00"].includes(pickupWindowStart)) return fail("Choose a valid pickup date and available two-hour window.");
    const localToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const dayOffset = (Date.parse(pickupDate + "T12:00:00Z") - Date.parse(localToday + "T12:00:00Z")) / 86_400_000;
    if (!Number.isInteger(dayOffset) || dayOffset < 1 || dayOffset > 7) return fail("Choose a pickup date within the next 7 days.");
    if (!Number.isInteger(bagCount) || bagCount < 1 || bagCount > 20) return fail("Choose between 1 and 20 bags.");
    if (!["wash-fold", "mixed"].includes(serviceType)) return fail("This laundry type needs a custom quote before payment.");
    if (Boolean(body.includesBedding) || Boolean(body.includesComforter)) return fail("Bedding, bulky items, and comforters require a custom quote before payment.");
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

    const fullAddress = [pickup.address, pickup.unit, pickup.city, pickup.state, pickup.zip, "USA"].filter(Boolean).join(", ");
    const geocoded = await geocodePickupAddress(fullAddress);
    if (!geocoded) {
      return fail("Address verification is temporarily unavailable. Please try again in a moment. No payment was taken.", 503);
    }
    const properties = geocoded.properties;
    if (normalizeUsState(properties.state ?? properties.statecode) !== pickup.stateCode) {
      return fail("We couldn't confirm this address. Please check the street, city, state, and ZIP code.");
    }
    pickup.county = String(properties.county ?? "").trim();
    if (!pickup.county) return fail("We couldn't confirm the county for this address. Please check the address.");
    const allowed = pickup.stateCode === "MO"
      ? ["bates", "caldwell", "cass", "clay", "clinton", "jackson", "lafayette", "platte", "ray"]
      : ["johnson", "leavenworth", "linn", "miami", "wyandotte"];
    const normalizedCounty = pickup.county.toLowerCase().replace(/\s+county$/i, "").trim();
    if (!allowed.includes(normalizedCounty)) return fail(`${pickup.county}, ${pickup.stateCode} is outside WashMate’s current Kansas City service area.`);

    const [longitude, latitude] = geocoded.coordinates;
    const validCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= 35 && latitude <= 42 && longitude >= -97 && longitude <= -93;
    if (!validCoordinates) return fail("We couldn't verify the pickup location. Please re-enter the address.");

    const admin = createAdminClient();
    const { data: orderRows, error: orderError } = await admin.rpc("wm_create_checkout_order_with_pickup", {
      p_customer_id: user.id,
      p_service_type: serviceType,
      p_bag_count: bagCount,
      p_bag_fill: bagFill,
      p_contact: contact,
      p_pickup_address: pickup,
      p_estimated_latitude: latitude,
      p_estimated_longitude: longitude,
      p_pickup_notes: String(body.pickupNotes ?? "").slice(0, 2000),
      p_laundry_notes: [String(body.laundryNotes ?? "").slice(0, 1600), "Customer acknowledged WashMate launch-period delay notice and 14-calendar-day maximum completion terms (notice version 2026-12-15)."].filter(Boolean).join("\n\n"),
      p_includes_bedding: false,
      p_includes_comforter: false,
      p_pickup_date: pickupDate,
      p_window_start: pickupWindowStart,
    });
    if (orderError || !orderRows?.length) return fail(orderError?.message ?? "We could not create your order.", 400);
    const order = orderRows[0] as { order_id: string; payment_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number };

    const releaseOrder = async () => {
      await Promise.all([
        admin.rpc("wm_release_pickup_window_hold", { p_order_id: order.order_id }),
        admin.from("payments").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", order.payment_id).eq("status", "pending"),
        admin.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", order.order_id).eq("status", "pending_payment"),
      ]);
    };

    const { data: providerId, error: assignmentError } = await admin.rpc("wm_reserve_square_washer", { p_order_id: order.order_id });
    if (assignmentError || !providerId) {
      await releaseOrder();
      return fail("No approved Square-connected washer is available for that pickup window yet. Please choose another time or contact WashMate.", 409);
    }

    const [{ data: savedOrder, error: savedOrderError }, { data: seller, error: sellerError }] = await Promise.all([
      admin.from("orders").select("subtotal_cents,total_cents,commission_rate_bps,commission_cents,washer_share_cents,provider_id")
        .eq("id", order.order_id).eq("customer_id", user.id).maybeSingle(),
      admin.from("square_seller_connections").select("location_id,connection_status")
        .eq("provider_id", providerId).maybeSingle(),
    ]);
    if (savedOrderError || sellerError || !savedOrder || !seller || seller.connection_status !== "active" || savedOrder.provider_id !== providerId) {
      await releaseOrder();
      return fail("The assigned washer Square connection could not be verified. No payment was taken.", 503);
    }

    if (body.platform === "mobile") {
      const checkoutToken = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
      const { error: tokenError } = await admin.from("square_checkout_sessions").insert({
        token_hash: tokenHash,
        order_id: order.order_id,
        customer_id: user.id,
        expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
      if (tokenError) {
        await releaseOrder();
        return fail("A secure mobile checkout link could not be created. No payment was taken.", 500);
      }
      const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
      const checkoutUrl = new URL("/checkout/square", baseUrl);
      checkoutUrl.searchParams.set("token", checkoutToken);
      return NextResponse.json({ url: checkoutUrl.toString(), orderId: order.order_id, orderNumber: order.order_number });
    }

    return NextResponse.json({
      orderId: order.order_id,
      orderNumber: order.order_number,
      paymentId: order.payment_id,
      amountCents: savedOrder.total_cents,
      serviceSubtotalCents: savedOrder.subtotal_cents,
      commissionCents: savedOrder.commission_cents,
      washerShareCents: savedOrder.washer_share_cents,
      commissionRateBps: savedOrder.commission_rate_bps,
      squareApplicationId: appId,
      squareLocationId: seller.location_id,
      squareEnvironment: environment,
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "washmate_square_checkout_intent_failed", requestId, errorType: error instanceof Error ? error.name : "UnknownError", errorMessage: error instanceof Error ? error.message.slice(0, 240) : "Non-Error exception" }));
    return fail("We could not prepare secure Square checkout. Please try again or contact WashMate.", 500);
  }
}
