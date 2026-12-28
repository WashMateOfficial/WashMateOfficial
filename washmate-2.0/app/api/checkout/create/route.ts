import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PolicyConsentRequiredError, requireCurrentPolicyConsent } from "@/lib/policy-consent";

export const runtime = "nodejs";

const US_STATE_ENTRIES = [
  ["AL", "ALABAMA"], ["AK", "ALASKA"], ["AZ", "ARIZONA"], ["AR", "ARKANSAS"],
  ["CA", "CALIFORNIA"], ["CO", "COLORADO"], ["CT", "CONNECTICUT"], ["DE", "DELAWARE"],
  ["DC", "DISTRICT OF COLUMBIA"], ["FL", "FLORIDA"], ["GA", "GEORGIA"], ["HI", "HAWAII"],
  ["ID", "IDAHO"], ["IL", "ILLINOIS"], ["IN", "INDIANA"], ["IA", "IOWA"],
  ["KS", "KANSAS"], ["KY", "KENTUCKY"], ["LA", "LOUISIANA"], ["ME", "MAINE"],
  ["MD", "MARYLAND"], ["MA", "MASSACHUSETTS"], ["MI", "MICHIGAN"], ["MN", "MINNESOTA"],
  ["MS", "MISSISSIPPI"], ["MO", "MISSOURI"], ["MT", "MONTANA"], ["NE", "NEBRASKA"],
  ["NV", "NEVADA"], ["NH", "NEW HAMPSHIRE"], ["NJ", "NEW JERSEY"], ["NM", "NEW MEXICO"],
  ["NY", "NEW YORK"], ["NC", "NORTH CAROLINA"], ["ND", "NORTH DAKOTA"], ["OH", "OHIO"],
  ["OK", "OKLAHOMA"], ["OR", "OREGON"], ["PA", "PENNSYLVANIA"], ["RI", "RHODE ISLAND"],
  ["SC", "SOUTH CAROLINA"], ["SD", "SOUTH DAKOTA"], ["TN", "TENNESSEE"], ["TX", "TEXAS"],
  ["UT", "UTAH"], ["VT", "VERMONT"], ["VA", "VIRGINIA"], ["WA", "WASHINGTON"],
  ["WV", "WEST VIRGINIA"], ["WI", "WISCONSIN"], ["WY", "WYOMING"],
] as const;
const US_STATE_CODES = new Map<string, string>(
  US_STATE_ENTRIES.flatMap(([code, name]) => [[code, code] as const, [name, code] as const]),
);

function normalizeUsState(value: unknown): string {
  return US_STATE_CODES.get(String(value ?? "").trim().toUpperCase()) ?? "";
}

type PickupWindow = {
  window_start: string;
  window_end: string;
  available: boolean;
  eligible_washer_count: number;
};
type CreatedOrder = { order_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number };

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const fail = (message: string, status = 400, code = "booking_validation_failed") =>
    NextResponse.json({ error: message, code, requestId }, { status });

  try {
    if (process.env.STRIPE_CONNECT_ENABLED !== "true") {
      return fail("WashMate booking is temporarily paused while Stripe Connect washer payouts are being configured.", 503, "stripe_connect_unavailable");
    }
    const stripeEnvironment = process.env.STRIPE_ENVIRONMENT?.trim().toLowerCase();
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY?.trim();
    const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (stripeEnvironment !== "sandbox" || !stripeSecretKey?.startsWith("sk_test_") ||
        !stripeWebhookSecret?.startsWith("whsec_")) {
      return fail("Stripe sandbox checkout is not fully configured yet. Please try again later.", 503, "stripe_environment_unavailable");
    }

    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in or create a WashMate account before submitting your order.", 401, "authentication_required");

    const body = await request.json();
    try {
      await requireCurrentPolicyConsent(user.id, body.policyConsentAccepted === true, "customer_order");
    } catch (consentError) {
      if (consentError instanceof PolicyConsentRequiredError) {
        return fail(consentError.message, 428, "policy_consent_required");
      }
      throw consentError;
    }
    const serviceType = String(body.serviceType ?? "");
    const bagCount = Number(body.bagCount);
    const bagFill = String(body.bagFill ?? "");
    const pickupDate = String(body.pickupDate ?? "");

    if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate)) {
      return fail("Choose a valid pickup date.");
    }
    const parsedPickupDate = new Date(`${pickupDate}T12:00:00.000Z`);
    if (Number.isNaN(parsedPickupDate.getTime()) || parsedPickupDate.toISOString().slice(0, 10) !== pickupDate) {
      return fail("Choose a valid pickup date.");
    }
    if (body.fulfillmentDelayAccepted !== true) return fail("Please acknowledge the launch-period fulfillment notice before submitting.");

    const localToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const dayOffset = (Date.parse(pickupDate + "T12:00:00Z") - Date.parse(localToday + "T12:00:00Z")) / 86_400_000;
    if (!Number.isInteger(dayOffset) || dayOffset < 1 || dayOffset > 7) {
      return fail("Choose a pickup date within the next 7 days.");
    }
    if (!Number.isInteger(bagCount) || bagCount < 1 || bagCount > 20) return fail("Choose between 1 and 20 bags.");
    if (bagCount > 3) return fail("Orders of 4 or more bags require a custom quote. Please contact WashMate before submitting.", 400, "custom_quote_required");
    if (!["wash-fold", "mixed"].includes(serviceType)) return fail("This laundry type needs a custom quote before submitting.");
    if (Boolean(body.includesBedding) || Boolean(body.includesComforter)) return fail("Bedding, bulky items, and comforters require a custom quote before submitting.");

    const contact = {
      firstName: String(body.contact?.firstName ?? "").trim().slice(0, 80),
      lastName: String(body.contact?.lastName ?? "").trim().slice(0, 80),
      email: String(body.contact?.email ?? "").trim().slice(0, 254),
      phone: String(body.contact?.phone ?? "").trim().slice(0, 40),
    };
    if (!contact.firstName || !contact.lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email) || !contact.phone) {
      return fail("Please provide a valid name, email, and phone number.");
    }

    const stateInput = String(body.pickup?.state ?? "").trim();
    const stateCode = normalizeUsState(stateInput);
    const pickup = {
      address: String(body.pickup?.address ?? "").trim().slice(0, 180),
      unit: String(body.pickup?.unit ?? "").trim().slice(0, 80),
      city: String(body.pickup?.city ?? "").trim().slice(0, 100),
      state: stateCode,
      stateCode,
      zip: String(body.pickup?.zip ?? "").trim(),
      country: "US",
      addressSource: "manual",
      addressSelectionStatus: "customer_entered",
    };
    if (!pickup.address || !pickup.city || !pickup.state || !/^\d{5}$/.test(pickup.zip)) {
      return fail("Enter the complete pickup address: street, city, state, and five-digit ZIP code.");
    }

    if (!pickup.address || !pickup.city || !pickup.state || !/^\d{5}$/.test(pickup.zip)) {
      return fail("Enter a valid U.S. pickup address with a five-digit ZIP code.");
    }

    const requestedWindowStart = String(body.pickupWindowStart ?? "").trim();
    if (!/^(08|10|12|14|16):00$/.test(requestedWindowStart)) {
      return fail("Choose one of the available two-hour pickup windows.");
    }

    const admin = createAdminClient();
    const { data: availability, error: availabilityError } = await admin.rpc("wm_get_pickup_window_availability_for_request", {
      p_pickup_date: pickupDate,
      p_postal_code: pickup.zip,
      p_service_type: serviceType,
      p_is_test: true,
    });
    if (availabilityError) {
      console.error("WashMate request-specific pickup availability lookup failed:", availabilityError.code);
      return fail("Pickup availability is temporarily unavailable. Please try again.", 503, "pickup_availability_unavailable");
    }

    const pickupWindows = (availability ?? []) as PickupWindow[];
    const requestedWindow = pickupWindows.find((slot) => slot.window_start.slice(0, 5) === requestedWindowStart);
    if (!requestedWindow) {
      return fail("Choose one of the five supported two-hour pickup windows.");
    }
    if (requestedWindow.eligible_washer_count < 1) {
      return fail("No test washer is currently available for this ZIP code, service, and pickup window. Please choose another time or ZIP.", 422, "no_eligible_washer");
    }
    if (!requestedWindow.available) {
      return fail("That pickup window is full. Please choose another time.", 409, "pickup_capacity_unavailable");
    }
    const reservedWindow = requestedWindow;

    const orderArgs = {
      p_customer_id: user.id,
      p_service_type: serviceType,
      p_bag_count: bagCount,
      p_bag_fill: bagFill,
      p_contact: contact,
      p_pickup_address: pickup,
      p_estimated_latitude: null,
      p_estimated_longitude: null,
      p_pickup_notes: String(body.pickupNotes ?? "").slice(0, 2000),
      p_laundry_notes: [
        String(body.laundryNotes ?? "").slice(0, 1600),
        "Customer acknowledged WashMate launch-period fulfillment notice and 14-calendar-day maximum completion terms (notice version 2026-12-15).",
      ].filter(Boolean).join("\n\n"),
      p_includes_bedding: false,
      p_includes_comforter: false,
      p_pickup_date: pickupDate,
    };

    const { data: orderData, error: reservationError } = await admin.rpc("wm_create_test_checkout_order_with_pickup", {
      ...orderArgs,
      p_window_start: reservedWindow.window_start,
    });
    const orderRows = orderData as unknown as CreatedOrder[] | null;
    if (reservationError || !orderRows || orderRows.length === 0) {
      console.error("WashMate pickup reservation failed:", reservationError?.code ?? "no_order_returned");
      return fail("We couldn't reserve your selected pickup window. Please choose another time or try again.", 409, "pickup_reservation_conflict");
    }

    const order = orderRows[0];

    // Broadcast rows are durable but remain dormant until Stripe confirms payment.
    // The dispatch API and notification worker independently require a succeeded payment.

    return NextResponse.json({
      orderId: order.order_id,
      orderNumber: order.order_number,
      amountCents: order.amount_cents,
      estimatedWeightLbs: order.estimated_weight_lbs,
      pickupDate,
      pickupWindowStart: reservedWindow?.window_start.slice(0, 5),
      pickupWindowEnd: reservedWindow?.window_end.slice(0, 5),
      status: "pending_payment",
      awaitingWasherClaim: false,
      paymentRequired: true,
      message: "Your order and pickup window are reserved. Complete secure Stripe payment before the order is offered to washers.",
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "washmate_manual_address_order_failed",
      requestId,
      errorType: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message.slice(0, 240) : "Non-Error exception",
    }));
    return fail("We could not submit your order. Please try again or contact WashMate.", 500, "order_request_server_error");
  }
}
