import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkWashMateServiceArea } from "@/lib/service-area";
import { PolicyConsentRequiredError, requireCurrentPolicyConsent } from "@/lib/policy-consent";

export const runtime = "nodejs";

function normalizeUsState(value: unknown): "MO" | "KS" | "" {
  const state = String(value ?? "").trim().toUpperCase();
  if (state === "MISSOURI" || state === "MO") return "MO";
  if (state === "KANSAS" || state === "KS") return "KS";
  return "";
}

type PickupWindow = { window_start: string; window_end: string; available: boolean };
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
      zip: String(body.pickup?.zip ?? "").trim().slice(0, 5),
      country: "US",
      addressSource: "manual",
      addressSelectionStatus: "customer_entered",
    };
    if (!pickup.address || !pickup.city || !pickup.state || !/^\d{5}$/.test(pickup.zip)) {
      return fail("Enter the complete pickup address: street, city, state, and five-digit ZIP code.");
    }

    const serviceArea = checkWashMateServiceArea(pickup.zip);
    if (!serviceArea.ok) {
      return fail(serviceArea.reason === "configuration_missing" ? "WashMate service-area ZIP codes are not configured yet. Please contact WashMate before placing an order." : "WashMate is not serving that pickup ZIP code yet.", serviceArea.reason === "configuration_missing" ? 503 : 422, serviceArea.reason);
    }

    const admin = createAdminClient();
    const { data: availability, error: availabilityError } = await admin.rpc("wm_get_pickup_window_availability", {
      p_pickup_date: pickupDate,
    });
    if (availabilityError) {
      console.error("WashMate pickup availability lookup failed:", availabilityError.code);
      return fail("Pickup availability is temporarily unavailable. Please try again.", 503, "pickup_availability_unavailable");
    }

    const availableWindows = ((availability ?? []) as PickupWindow[])
      .filter((slot) => slot.available)
      .sort((a, b) => a.window_start.localeCompare(b.window_start));

    if (availableWindows.length === 0) {
      return fail("There are no pickup appointments left on that date. Please choose another date.", 409, "pickup_capacity_unavailable");
    }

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

    // Honor the exact two-hour window selected by the customer. Never silently
    // substitute an earlier slot when the requested slot is full or unavailable.
    const requestedWindowStart = String(body.pickupWindowStart ?? "").trim();
    if (!/^(08|10|12|14|16):00$/.test(requestedWindowStart)) {
      return fail("Choose one of the available two-hour pickup windows.");
    }
    const reservedWindow = availableWindows.find(
      (slot) => slot.window_start.slice(0, 5) === requestedWindowStart,
    );
    if (!reservedWindow) {
      return fail("That pickup window is no longer available. Please choose another time.", 409, "pickup_window_unavailable");
    }

    const { data: orderData, error: reservationError } = await admin.rpc("wm_create_checkout_order_with_pickup", {
      ...orderArgs,
      p_window_start: reservedWindow.window_start,
    });
    const orderRows = orderData as unknown as CreatedOrder[] | null;
    if (reservationError || !orderRows || orderRows.length === 0) {
      console.error("WashMate pickup reservation failed:", reservationError?.code ?? "no_order_returned");
      return fail("We couldn't reserve your selected pickup window. Please choose another time or try again.", 409, "pickup_reservation_conflict");
    }

    const order = orderRows[0];

    // The database trigger has already persisted one broadcast row per fully
    // approved washer. Deliver immediately when the worker secret is configured;
    // pending rows remain durable for the scheduled retry worker otherwise.
    const dispatchWorkerSecret = process.env.DISPATCH_WORKER_SECRET;
    if (dispatchWorkerSecret) {
      try {
        // Call the same Render instance over its local HTTP listener. Calling
        // request.url here sends a server-to-server request through Render's
        // public TLS proxy and can fail with TLS "wrong version number".
        const port = Number(process.env.PORT || 3000);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error("The application listener port is invalid.");
        }
        const fanoutUrl = new URL("/api/internal/dispatch/fanout", `http://127.0.0.1:${port}`);
        const fanoutResponse = await fetch(fanoutUrl, {
          method: "POST",
          headers: { Authorization: `Bearer ${dispatchWorkerSecret}` },
          cache: "no-store",
        });
        if (!fanoutResponse.ok) {
          console.error("WashMate dispatch fanout deferred:", fanoutResponse.status);
        }
      } catch (fanoutError) {
        console.error("WashMate dispatch fanout deferred:", fanoutError);
      }
    }

    return NextResponse.json({
      orderId: order.order_id,
      orderNumber: order.order_number,
      amountCents: order.amount_cents,
      estimatedWeightLbs: order.estimated_weight_lbs,
      pickupDate,
      pickupWindowStart: reservedWindow?.window_start.slice(0, 5),
      pickupWindowEnd: reservedWindow?.window_end.slice(0, 5),
      status: "awaiting_washer_claim",
      awaitingWasherClaim: true,
      paymentRequired: false,
      message: "Your request is saved and broadcast to every approved WashMate washer. The first washer to claim it will be assigned, then you will receive a secure Stripe checkout link. You have not been charged.",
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
