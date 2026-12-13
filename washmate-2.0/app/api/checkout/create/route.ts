import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function normalizeUsState(value: unknown): string {
  const state = String(value ?? "").trim().toUpperCase();
  if (state === "MISSOURI" || state === "MO") return "MO";
  if (state === "KANSAS" || state === "KS") return "KS";
  return state;
}

function squareConfig(request: Request) {
  const token = process.env.SQUARE_ACCESS_TOKEN?.trim();
  const locationId = process.env.SQUARE_LOCATION_ID?.trim();
  const environment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  const isPreviewHost = new URL(request.url).hostname === "washmate-2-0-preview-tpt9.onrender.com";
  if (!token || !locationId || !["sandbox", "production"].includes(environment ?? "")) return null;
  if (isPreviewHost && environment !== "sandbox") return null;
  return {
    token,
    locationId,
    environment,
    apiBase: environment === "sandbox" ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com",
  };
}

async function squareRequest(base: string, token: string, path: string, init: RequestInit = {}) {
  return fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Square-Version": "2026-11-18",
    },
    cache: "no-store",
  });
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  let stage = "request_received";
  const fail = (message: string, status = 400) => {
    console.error(JSON.stringify({ event: "washmate_checkout_failed", provider: "square", requestId, stage, status }));
    return NextResponse.json({ error: message, requestId }, { status });
  };

  try {
    const config = squareConfig(request);
    if (!config) return fail("Square checkout is not configured for this environment. Please contact WashMate.", 503);
    if (config.environment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED?.trim().toLowerCase() !== "true") {
      return fail("WashMate's Square tax configuration must be verified before live checkout is enabled. No payment link was created.", 503);
    }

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
    if (!contact.firstName || !contact.lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email) || !contact.phone) {
      return fail("Please provide a valid name, email, and phone number.");
    }
    const phoneDigits = contact.phone.replace(/\D/g, "");
    const squarePhone = phoneDigits.length === 10 ? `+1${phoneDigits}`
      : phoneDigits.length === 11 && phoneDigits.startsWith("1") ? `+${phoneDigits}` : "";
    if (!squarePhone) return fail("Please enter a valid 10-digit US phone number.");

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
    const geocodeResponse = await fetch(`https://photon.komoot.io/api/?${new URLSearchParams({ q: fullAddress, countrycode: "us", limit: "1", lang: "en" })}`, {
      headers: { Accept: "application/json" }, cache: "no-store",
    });
    if (!geocodeResponse.ok) return fail("We couldn't verify this pickup address right now. Please try again in a moment.", 503);
    const geocodeData = await geocodeResponse.json();
    const match = geocodeData.features?.[0];
    const properties = match?.properties ?? {};
    const matchedState = normalizeUsState(properties.state ?? properties.statecode);
    pickup.county = String(properties.county ?? "").trim();
    if (!match || matchedState !== pickup.stateCode || !pickup.county) {
      return fail("We couldn't confirm this address within the Kansas City service area. Please check the street, city, state, and ZIP code.");
    }

    const allowed = pickup.stateCode === "MO"
      ? ["bates", "caldwell", "cass", "clay", "clinton", "jackson", "lafayette", "platte", "ray"]
      : ["johnson", "leavenworth", "linn", "miami", "wyandotte"];
    const normalizedCounty = pickup.county.toLowerCase().replace(/\s+county$/i, "").trim();
    if (!allowed.includes(normalizedCounty)) return fail(`${pickup.county}, ${pickup.stateCode} is outside WashMate’s current Kansas City service area.`);

    stage = "order_creation";
    const [lon, lat] = match.geometry?.coordinates ?? [];
    const validCoordinates = Number.isFinite(lat) && Number.isFinite(lon) && lat >= 35 && lat <= 42 && lon >= -97 && lon <= -93;
    const { data: orderRows, error: orderError } = await admin.rpc("wm_create_checkout_order", {
      p_customer_id: user.id,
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
    if (orderError || !orderRows?.length) return fail("We could not create your order. Please review your details.", 400);

    const order = orderRows[0] as {
      order_id: string; payment_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number;
    };
    const abandonPendingOrder = async () => {
      await Promise.all([
        admin.from("payments").update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("id", order.payment_id).eq("status", "pending"),
        admin.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() })
          .eq("id", order.order_id).eq("status", "pending_payment"),
      ]);
    };
    const laundryCents = Math.max(2500, Math.round(Number(order.estimated_weight_lbs) * 189));
    const amountCents = Number(order.amount_cents);
    const distanceCents = amountCents - laundryCents;
    if (!Number.isSafeInteger(amountCents) || !Number.isSafeInteger(laundryCents) || laundryCents < 1 ||
        !Number.isSafeInteger(distanceCents) || distanceCents < 1) {
      await abandonPendingOrder();
      return fail("The saved order estimate could not be verified. Please review your booking and try again.", 500);
    }

    stage = "square_payment_link_creation";
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const mobileReturn = body.platform === "mobile";
    const redirectUrl = `${baseUrl}/checkout/success?order_id=${encodeURIComponent(order.order_id)}${mobileReturn ? "&platform=mobile" : ""}`;
    let squareResponse: Response;
    try {
      squareResponse = await squareRequest(config.apiBase, config.token, "/v2/online-checkout/payment-links", {
      method: "POST",
      body: JSON.stringify({
        idempotency_key: `washmate-${order.order_id}`,
        description: `WashMate order #${order.order_number}`,
        payment_note: `WashMate order #${order.order_number}`,
        order: {
          location_id: config.locationId,
          reference_id: order.payment_id,
          line_items: [
            {
              name: "WashMate wash & fold",
              quantity: "1",
              base_price_money: { amount: laundryCents, currency: "USD" },
              note: `${order.estimated_weight_lbs} estimated lb · ${bagCount} bag(s); final weight may be confirmed after pickup`,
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
          redirect_url: redirectUrl,
          ask_for_shipping_address: false,
          allow_tipping: false,
          enable_coupon: false,
          enable_loyalty: false,
          merchant_support_email: "washmate56@gmail.com",
        },
        pre_populated_data: {
          buyer_email: contact.email,
          buyer_phone_number: squarePhone,
        },
      }),
      });
    } catch {
      await abandonPendingOrder();
      return fail("Square could not be reached to start secure checkout. No payment was taken; please try again.", 503);
    }
    const squareData = await squareResponse.json().catch(() => ({}));
    const paymentLink = squareData.payment_link;
    if (!squareResponse.ok || !paymentLink?.id || !paymentLink?.url || !paymentLink?.order_id) {
      if (paymentLink?.id) {
        await squareRequest(config.apiBase, config.token, `/v2/online-checkout/payment-links/${encodeURIComponent(paymentLink.id)}`, { method: "DELETE" }).catch(() => undefined);
      }
      await abandonPendingOrder();
      console.error(JSON.stringify({ event: "washmate_square_checkout_create_failed", requestId, status: squareResponse.status }));
      return fail("Square could not start secure checkout. Your order was not submitted for payment. Please try again.", 502);
    }

    stage = "payment_link_attachment";
    const { error: attachError } = await admin.from("payments").update({
      payment_provider: "square",
      square_payment_link_id: paymentLink.id,
      square_order_id: paymentLink.order_id,
      updated_at: new Date().toISOString(),
    }).eq("id", order.payment_id).eq("order_id", order.order_id).eq("status", "pending");
    if (attachError) {
      await squareRequest(config.apiBase, config.token, `/v2/online-checkout/payment-links/${encodeURIComponent(paymentLink.id)}`, { method: "DELETE" }).catch(() => undefined);
      await abandonPendingOrder();
      return fail("Your secure Square checkout could not be linked to the order. No payment was taken.", 500);
    }

    return NextResponse.json({ url: paymentLink.url, orderNumber: order.order_number, orderId: order.order_id });
  } catch (error) {
    console.error(JSON.stringify({ event: "washmate_checkout_unhandled_error", provider: "square", requestId, stage, errorType: error instanceof Error ? error.name : "UnknownError" }));
    return NextResponse.json({ error: "We could not start secure checkout. Please try again or contact WashMate.", requestId }, { status: 500 });
  }
}
