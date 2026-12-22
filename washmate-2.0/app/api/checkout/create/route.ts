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

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const fail = (message: string, status = 400) =>
    NextResponse.json({ error: message, requestId }, { status });
  try {
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return fail("Please sign in or create a WashMate account before submitting your order.", 401);

    const body = await request.json();
    const serviceType = String(body.serviceType ?? "");
    const bagCount = Number(body.bagCount);
    const bagFill = String(body.bagFill ?? "");
    const pickupDate = String(body.pickupDate ?? "");
    const pickupWindowStart = String(body.pickupWindowStart ?? "");
    if (body.fulfillmentDelayAccepted !== true) return fail("Please acknowledge the launch-period fulfillment notice before submitting.");
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(pickupDate) || !["08:00", "10:00", "12:00", "14:00", "16:00"].includes(pickupWindowStart)) {
      return fail("Choose a valid pickup date and available two-hour window.");
    }
    const localToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const dayOffset = (Date.parse(pickupDate + "T12:00:00Z") - Date.parse(localToday + "T12:00:00Z")) / 86_400_000;
    if (!Number.isInteger(dayOffset) || dayOffset < 1 || dayOffset > 7) return fail("Choose a pickup date within the next 7 days.");
    if (!Number.isInteger(bagCount) || bagCount < 1 || bagCount > 20) return fail("Choose between 1 and 20 bags.");
    if (!["wash-fold", "mixed"].includes(serviceType)) return fail("This laundry type needs a custom quote before submitting.");
    if (Boolean(body.includesBedding) || Boolean(body.includesComforter)) return fail("Bedding, bulky items, and comforters require a custom quote before submitting.");

    const contact = {
      firstName: String(body.contact?.firstName ?? "").trim().slice(0, 80),
      lastName: String(body.contact?.lastName ?? "").trim().slice(0, 80),
      email: String(body.contact?.email ?? "").trim().slice(0, 254),
      phone: String(body.contact?.phone ?? "").trim().slice(0, 40),
    };
    if (!contact.firstName || !contact.lastName || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(contact.email) || !contact.phone) {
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
    if (!pickup.address || !pickup.city || !pickup.state || !/^\\d{5}$/.test(pickup.zip)) {
      return fail("Enter the complete pickup address: street, city, state, and five-digit ZIP code.");
    }

    const admin = createAdminClient();
    const { data: orderRows, error: orderError } = await admin.rpc("wm_create_checkout_order_with_pickup", {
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
      ].filter(Boolean).join("\\n\\n"),
      p_includes_bedding: false,
      p_includes_comforter: false,
      p_pickup_date: pickupDate,
      p_window_start: pickupWindowStart,
    });
    if (orderError || !orderRows?.length) {
      console.error("WashMate manual-address order creation failed:", orderError?.message);
      return fail(orderError?.message ?? "We could not create your order. Please try again.", 400);
    }
    const order = orderRows[0] as { order_id: string; order_number: number; amount_cents: number; estimated_weight_lbs: number };
    return NextResponse.json({
      orderId: order.order_id,
      orderNumber: order.order_number,
      amountCents: order.amount_cents,
      estimatedWeightLbs: order.estimated_weight_lbs,
      status: "awaiting_admin_assignment",
      awaitingAdminAssignment: true,
      paymentRequired: false,
      message: "Your request is saved. WashMate will assign an eligible washer and then send you a secure Square checkout link. You have not been charged.",
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "washmate_manual_address_order_failed",
      requestId,
      errorType: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message.slice(0, 240) : "Non-Error exception",
    }));
    return fail("We could not submit your order. Please try again or contact WashMate.", 500);
  }
}
