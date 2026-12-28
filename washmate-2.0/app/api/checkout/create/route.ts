import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function normalizeUsState(value: unknown): "MO" | "KS" | "" {
  const state = String(value ?? "").trim().toUpperCase();
  if (state === "MISSOURI" || state === "MO") return "MO";
  if (state === "KANSAS" || state === "KS") return "KS";
  return "";
}

type PickupWindow = { window_start: string; window_end: string; available: boolean };
type CreatedOrder = { order_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number };
type SavedPricingOrder = { subtotal_cents: number; distance_fee_cents: number; tax_cents: number; total_cents: number; estimated_bag_count: number; estimated_weight_lbs: number; washer_share_cents: number; commission_cents: number; booking_details: Record<string, unknown> | null };
type SavedPricingPayment = { square_processing_fee_estimated_cents: number | null; washer_target_cents: number | null };

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const fail = (message: string, status = 400, code = "booking_validation_failed") =>
    NextResponse.json({ error: message, code, requestId }, { status });

  try {
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in or create a WashMate account before submitting your order.", 401, "authentication_required");

    const body = await request.json();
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

    // Reserve the earliest available two-hour slot. If another customer takes
    // it between the availability read and reservation, try the next slot.
    let orderRows: CreatedOrder[] | null = null;
    let reservedWindow: PickupWindow | null = null;
    let lastReservationError: { code?: string; message?: string } | null = null;
    for (const slot of availableWindows) {
      const { data, error } = await admin.rpc("wm_create_checkout_order_with_pickup", {
        ...orderArgs,
        p_window_start: slot.window_start,
      });
      const rows = data as unknown as CreatedOrder[] | null;
      if (!error && rows && rows.length > 0) {
        orderRows = rows;
        reservedWindow = slot;
        break;
      }
      lastReservationError = error ?? { message: "No order was returned." };
      const capacityRace = /filled|capacity|available pickup window/i.test(error?.message ?? "");
      if (!capacityRace) break;
    }

    if (!orderRows || orderRows.length === 0) {
      if (lastReservationError) console.error("WashMate pickup reservation failed:", lastReservationError.code ?? "unknown");
      return fail("We couldn't reserve a pickup appointment for that date. Please choose another date or try again.", 409, "pickup_reservation_conflict");
    }

    const order = orderRows[0];

    // Read the authoritative pricing snapshot written by the database triggers.
    // This keeps the customer receipt aligned with the exact values saved to the order.
    const [{ data: savedOrder, error: savedOrderError }, { data: savedPayment, error: savedPaymentError }] = await Promise.all([
      admin.from("orders")
        .select("subtotal_cents,distance_fee_cents,tax_cents,total_cents,estimated_bag_count,estimated_weight_lbs,washer_share_cents,commission_cents,booking_details")
        .eq("id", order.order_id).eq("customer_id", user.id).maybeSingle(),
      admin.from("payments")
        .select("square_processing_fee_estimated_cents,washer_target_cents")
        .eq("order_id", order.order_id).eq("customer_id", user.id).maybeSingle(),
    ]);
    let pricingEstimate: Record<string, number | string> | null = null;
    if (savedOrderError || savedPaymentError || !savedOrder || !savedPayment
      || !Number.isSafeInteger(savedOrder.subtotal_cents)
      || !Number.isSafeInteger(savedOrder.total_cents)
      || !Number.isSafeInteger(savedOrder.washer_share_cents)
      || !Number.isSafeInteger(savedOrder.commission_cents)
      || savedPayment.square_processing_fee_estimated_cents == null
      || savedPayment.washer_target_cents !== savedOrder.washer_share_cents) {
      console.error("WashMate order pricing snapshot missing:", savedOrderError?.code ?? savedPaymentError?.code ?? "pricing_snapshot_incomplete");
    } else {
      const snapshot = (savedOrder.booking_details?.pricing_snapshot ?? {}) as Record<string, unknown>;
      pricingEstimate = {
        currency: "USD",
        bagCount: savedOrder.estimated_bag_count,
        estimatedWeightLbs: Number(savedOrder.estimated_weight_lbs),
        laundrySubtotalCents: savedOrder.subtotal_cents,
        pickupDeliveryFeeCents: savedOrder.distance_fee_cents,
        taxCents: savedOrder.tax_cents,
        customerTotalCents: savedOrder.total_cents,
        washerEarningsCents: savedOrder.washer_share_cents,
        washmateGrossShareCents: Number(snapshot.washmate_gross_share_cents ?? Math.round(savedOrder.subtotal_cents * 0.35)),
        squareProcessingFeeEstimateCents: savedPayment.square_processing_fee_estimated_cents,
        washmateApplicationFeeEstimateCents: savedOrder.commission_cents,
        pricingVersion: String(snapshot.pricing_version ?? "washfold_bag_tiers_25_35_45_pickup_5_99_v4"),
      };
    }

    // The database trigger has already persisted one broadcast row per fully
    // approved washer. Deliver immediately when the worker secret is configured;
    // pending rows remain durable for the scheduled retry worker otherwise.
    const dispatchWorkerSecret = process.env.DISPATCH_WORKER_SECRET;
    if (dispatchWorkerSecret) {
      try {
        const fanoutResponse = await fetch(new URL("/api/internal/dispatch/fanout", request.url), {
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
      pricingEstimate,
      pickupDate,
      pickupWindowStart: reservedWindow?.window_start.slice(0, 5),
      pickupWindowEnd: reservedWindow?.window_end.slice(0, 5),
      status: "awaiting_washer_claim",
      awaitingWasherClaim: true,
      paymentRequired: false,
      message: "Your request is saved and broadcast to every approved WashMate washer. The first washer to claim it will be assigned, then you will receive a secure Square checkout link. You have not been charged.",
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
