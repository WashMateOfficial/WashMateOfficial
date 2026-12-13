import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function centralDateString() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}
function maxPickupDate() {
  const max = new Date(centralDateString() + "T00:00:00.000Z");
  max.setUTCDate(max.getUTCDate() + 7);
  return max.toISOString().slice(0, 10);
}

export async function POST(request: Request) {
  try {
    const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
    const stripeMode = secretKey?.startsWith("sk_live_") ? "live" : secretKey?.startsWith("sk_test_") ? "test" : null;
    if (!secretKey || !stripeMode) return NextResponse.json({ error: "Payment verification is unavailable." }, { status: 503 });

    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return NextResponse.json({ error: "Sign in to schedule your paid order." }, { status: 401 });

    const body = await request.json();
    const sessionId = String(body.sessionId ?? "");
    const pickupDate = String(body.pickupDate ?? "");
    const windowStart = String(body.windowStart ?? "");
    const backupWindowStart = String(body.backupWindowStart ?? "");
    const expectedPrefix = stripeMode === "live" ? "cs_live_" : "cs_test_";
    if (!sessionId.startsWith(expectedPrefix)) return NextResponse.json({ error: "Invalid Stripe checkout session." }, { status: 400 });
    const validWindows = ["08:00", "10:00", "12:00", "14:00", "16:00"];
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(pickupDate) || !validWindows.includes(windowStart) || !validWindows.includes(backupWindowStart) || backupWindowStart === windowStart) {
      return NextResponse.json({ error: "Choose two different pickup windows on the selected date." }, { status: 400 });
    }

    if (pickupDate < centralDateString() || pickupDate > maxPickupDate()) {
      return NextResponse.json({ error: "Choose a pickup date within the next 7 days. Future dates require a recurring service plan." }, { status: 400 });
    }

    const stripe = new Stripe(secretKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const orderId = session.metadata?.order_id;
    if (session.payment_status !== "paid" || session.metadata?.customer_id !== user.id || !orderId) {
      return NextResponse.json({ error: "A completed payment for this WashMate account is required before scheduling." }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: backupAvailability, error: backupAvailabilityError } = await admin.rpc("wm_get_pickup_window_availability", { p_pickup_date: pickupDate });
    if (backupAvailabilityError) return NextResponse.json({ error: "We could not verify your backup pickup window. Please try again." }, { status: 503 });
    const backupSlot = (backupAvailability ?? []).find((slot: { window_start: string; available: boolean }) => slot.window_start.slice(0, 5) === backupWindowStart);
    if (!backupSlot?.available) return NextResponse.json({ error: "Your second-choice pickup window is no longer available. Choose another backup window." }, { status: 409 });

    const { data, error } = await admin.rpc("wm_reserve_paid_order_pickup_window", {
      p_order_id: orderId,
      p_customer_id: user.id,
      p_pickup_date: pickupDate,
      p_window_start: windowStart,
    });
    if (error) {
      const message = error.message || "That pickup time could not be reserved.";
      const status = /filled|available time|already started/i.test(message) ? 409 : 400;
      return NextResponse.json({ error: message }, { status });
    }

    // Keep the structured receipt records in sync with the pickup time selected
    // after payment. Receipt-record update failures do not undo a confirmed slot.
    const { data: order } = await admin.from("orders")
      .select("requested_pickup_window_start,requested_pickup_window_end,booking_details")
      .eq("id", orderId).eq("customer_id", user.id).maybeSingle();
    if (order) {
      const backupOption = { pickupDate, windowStart: backupWindowStart,
        windowEnd: String((backupAvailability ?? []).find((slot: { window_start: string }) => slot.window_start.slice(0, 5) === backupWindowStart)?.window_end ?? ""),
        timezone: "America/Chicago", preference: "second_choice" };
      const existingDetails = order.booking_details && typeof order.booking_details === "object" ? order.booking_details as Record<string, unknown> : {};
      await admin.from("orders").update({ booking_details: { ...existingDetails, backupPickupOption: backupOption } }).eq("id", orderId).eq("customer_id", user.id);
      for (const table of ["customer_receipts", "washmate_receipts"] as const) {
        const { data: receipt } = await admin.from(table).select("receipt_snapshot").eq("order_id", orderId).maybeSingle();
        if (receipt?.receipt_snapshot && typeof receipt.receipt_snapshot === "object") {
          await admin.from(table).update({
            receipt_snapshot: {
              ...(receipt.receipt_snapshot as Record<string, unknown>),
              pickupWindowStart: order.requested_pickup_window_start,
              pickupWindowEnd: order.requested_pickup_window_end,
              pickupWindowStatus: "confirmed",
              backupPickupOption: backupOption,
            },
          }).eq("order_id", orderId);
        }
      }
    }
    return NextResponse.json({ reservation: data, backupPickupOption: { pickupDate, windowStart: backupWindowStart }, orderNumber: session.metadata?.order_number ?? null });
  } catch (error) {
    console.error("WashMate paid pickup scheduling failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "We could not reserve that pickup time. Please try again." }, { status: 500 });
  }
}
