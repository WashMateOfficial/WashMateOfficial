import { NextResponse } from "next/server";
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

function sanitizeSquareDiagnostic(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\\+?\\d[\\d .()\\-]{7,}\\d/g, "[redacted-number]")
    .replace(/\\b\\d{5}(?:-\\d{4})?\\b/g, "[redacted-postal-code]")
    .replace(/\\b(?:\\d{1,6}\\s+[\\w.'-]+\\s+(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|boulevard|blvd|way)\\b[^,]*)/gi, "[redacted-address]")
    .replace(/(?:bearer|token)\\s+[A-Za-z0-9._~-]+/gi, "[redacted-credential]")
    .replace(/[\\r\\n\\t]+/g, " ")
    .slice(0, 300);
}

function normalizePhoneForSquare(value: string): string | null {
  const trimmed = value.trim();
  if (/^\+[1-9]\d{7,14}$/.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits.startsWith("1")) return "+" + digits;
  return null;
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
    // Square secrets, checkout URLs, or raw provider error messages.
    console.error(JSON.stringify({ event: "washmate_checkout_failed", requestId, stage, failureCode: `${stage}_${status}`, status }));
    return NextResponse.json({ error: message, requestId }, { status });
  };
  try {
    const squareToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
    const squareEnvironment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
    const squareLocationId = process.env.SQUARE_LOCATION_ID?.trim();
    if (!squareToken || !squareLocationId || !["sandbox", "production"].includes(squareEnvironment ?? "")) {
      console.error(JSON.stringify({ event: "washmate_square_config_invalid", requestId, hasToken: Boolean(squareToken), hasLocation: Boolean(squareLocationId), environment: squareEnvironment ?? "missing" }));
      return fail("Secure checkout is not configured. Please contact WashMate if this continues.", 503);
    }
    const hostname = new URL(request.url).hostname;
    const isTestHost = hostname.includes("test") || hostname.includes("preview");
    if (isTestHost && squareEnvironment !== "sandbox") return fail("WashMate testing accepts Square Sandbox payments only. No charge was started.", 503);
    if (squareEnvironment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED?.trim() !== "true") {
      return fail("Live checkout is temporarily unavailable while WashMate verifies its tax settings. No payment was started.", 503);
    }
    stage = "authentication";
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in or create a WashMate account before checkout.", 401);

    stage = "booking_validation";
    const admin = createAdminClient();
    const body = await request.json();
    if (body.fulfillmentTermsAccepted !== true) return fail("Please acknowledge WashMate’s launch-period fulfillment notice before checkout.");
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
      p_laundry_notes: [String(body.laundryNotes ?? "").slice(0, 1600), "Customer accepted WashMate launch-period fulfillment terms: 14-calendar-day maximum completion period from payment confirmation."].filter(Boolean).join("\n\n"),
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
    // Standard customer pricing: no paid membership or member discount is offered.
    const checkoutLaundryCents = Math.max(2500, Math.round(Number(order.estimated_weight_lbs) * 189));

    // Mark this newly created payment as Square-owned before creating the hosted link.
    const { data: providerPayment, error: providerUpdateError } = await admin.from("payments").update({
      payment_provider: "square",
      updated_at: new Date().toISOString(),
    }).eq("id", order.payment_id).eq("customer_id", user.id).eq("status", "pending").select("id").maybeSingle();
    if (providerUpdateError || !providerPayment) {
      await releaseCreatedOrder();
      return fail("We could not prepare your secure payment record. Please try again.", 500);
    }

    stage = "square_payment_link_creation";
    const laundryCents = checkoutLaundryCents;
    const amountCents = Number(order.amount_cents);
    const distanceCents = amountCents - laundryCents;
    if (!Number.isSafeInteger(amountCents) || !Number.isSafeInteger(laundryCents) || laundryCents < 1 || !Number.isSafeInteger(distanceCents) || distanceCents < 1) {
      await releaseCreatedOrder();
      return fail("The saved order estimate could not be verified. Please review your booking and try again.", 500);
    }

    const mobileReturn = body.platform === "mobile";
    const squarePhone = normalizePhoneForSquare(contact.phone);
    const baseUrl = new URL(request.url).origin;
    const redirectUrl = new URL("/checkout/success", baseUrl);
    redirectUrl.searchParams.set("payment_id", order.payment_id);
    if (mobileReturn) redirectUrl.searchParams.set("platform", "mobile");
    const squareBaseUrl = squareEnvironment === "sandbox" ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";
    let squareResult: {
      payment_link?: { id?: string; order_id?: string; url?: string };
      related_resources?: { orders?: Array<{ id?: string; total_money?: { amount?: number; currency?: string } }> };
      errors?: Array<{ category?: string; code?: string; field?: string; detail?: string }>;
    };
    try {
      const squareResponse = await fetch(squareBaseUrl + "/v2/online-checkout/payment-links", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + squareToken,
          "Square-Version": "2026-11-18",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idempotency_key: "washmate-checkout-" + order.order_id,
          description: "WashMate order #" + order.order_number,
          order: {
            location_id: squareLocationId,
            reference_id: order.payment_id,
            line_items: [
              {
                name: "WashMate wash & fold",
                quantity: "1",
                base_price_money: { amount: laundryCents, currency: "USD" },
                note: String(order.estimated_weight_lbs) + " estimated lb · " + bagCount + " bag(s)",
              },
              {
                name: "Pickup & delivery distance fee",
                quantity: "1",
                base_price_money: { amount: distanceCents, currency: "USD" },
              },
            ],
            pricing_options: { auto_apply_taxes: true },
          },
          checkout_options: {
            redirect_url: redirectUrl.toString(),
            merchant_support_email: "washmate56@gmail.com",
          },
          pre_populated_data: {
            buyer_email: contact.email,
            ...(squarePhone ? { buyer_phone_number: squarePhone } : {}),
          },
          payment_note: "WashMate order #" + order.order_number,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      squareResult = await squareResponse.json().catch(() => ({}));
      if (!squareResponse.ok || !squareResult.payment_link?.id || !squareResult.payment_link.order_id || !squareResult.payment_link.url) {
        await releaseCreatedOrder();
        // Capture Square's validation explanation, but scrub common customer identifiers
        // and credentials. Never log request/response bodies or payment-link URLs.
        console.error(JSON.stringify({
          event: "washmate_square_checkout_failed",
          requestId,
          squareRequestId: squareResponse.headers.get("x-square-request-id") ?? undefined,
          status: squareResponse.status,
          hasPaymentLink: Boolean(squareResult.payment_link),
          hasPaymentLinkId: Boolean(squareResult.payment_link?.id),
          hasOrderId: Boolean(squareResult.payment_link?.order_id),
          hasCheckoutUrl: Boolean(squareResult.payment_link?.url),
          errors: (squareResult.errors ?? []).map((item) => ({
            category: item.category,
            code: item.code,
            field: item.field,
            detail: sanitizeSquareDiagnostic(item.detail),
          })),
        }));
        return fail("Square could not create a secure checkout link. Please try again.", 502);
      }
    } catch (error) {
      await releaseCreatedOrder();
      console.error(JSON.stringify({ event: "washmate_square_checkout_unavailable", requestId, errorType: error instanceof Error ? error.name : "UnknownError" }));
      return fail("Square checkout is temporarily unavailable. Please try again.", 502);
    }

    const squareOrder = squareResult.related_resources?.orders?.find((item) => item.id === squareResult.payment_link?.order_id);
    const squareOrderTotal = Number(squareOrder?.total_money?.amount ?? -1);
    if (squareOrder?.total_money?.currency !== "USD" || !Number.isSafeInteger(squareOrderTotal) || squareOrderTotal < amountCents) {
      const linkId = squareResult.payment_link.id;
      await fetch(squareBaseUrl + "/v2/online-checkout/payment-links/" + encodeURIComponent(linkId), {
        method: "DELETE",
        headers: { Authorization: "Bearer " + squareToken, "Square-Version": "2026-11-18" },
      }).catch(() => undefined);
      await releaseCreatedOrder();
      return fail("Square returned an order total that did not match the WashMate estimate. No payment was taken.", 502);
    }

    stage = "square_payment_attachment";
    const { error: attachError } = await admin.from("payments").update({
      square_payment_link_id: squareResult.payment_link.id,
      square_order_id: squareResult.payment_link.order_id,
      updated_at: new Date().toISOString(),
    }).eq("id", order.payment_id).eq("customer_id", user.id).eq("status", "pending").eq("payment_provider", "square");
    if (attachError) {
      await fetch(squareBaseUrl + "/v2/online-checkout/payment-links/" + encodeURIComponent(squareResult.payment_link.id), {
        method: "DELETE",
        headers: { Authorization: "Bearer " + squareToken, "Square-Version": "2026-11-18" },
      }).catch(() => undefined);
      await releaseCreatedOrder();
      return fail("Your secure checkout could not be linked to the order. No payment was taken.", 500);
    }

    const checkoutUrl = new URL(squareResult.payment_link.url);
    if (checkoutUrl.protocol !== "https:" || !(checkoutUrl.hostname === "square.link" || checkoutUrl.hostname.endsWith(".square.link") || checkoutUrl.hostname.endsWith(".squareup.com"))) {
      await releaseCreatedOrder();
      return fail("Square returned an unexpected checkout address. Please contact WashMate.", 502);
    }
    await captureServerAnalyticsEvent("checkout_started", user.id, {
      $insert_id: "washmate-checkout-" + squareResult.payment_link.id,
      $session_id: analyticsSessionId,
      service_type: serviceType,
      bag_count: bagCount,
      app_environment: process.env.NEXT_PUBLIC_APP_ENV ?? "unknown",
      payment_provider: "square",
    });
    return NextResponse.json({ url: squareResult.payment_link.url, orderNumber: order.order_number, paymentId: order.payment_id });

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
