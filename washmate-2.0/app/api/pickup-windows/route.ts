import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") ?? "";
  const postalCode = (params.get("zip") ?? "").trim();
  const serviceType = (params.get("serviceType") ?? "").trim();

  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Choose a valid pickup date." }, { status: 400 });
  }
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: "Choose a valid pickup date." }, { status: 400 });
  }
  if (!/^\\d{5}$/.test(postalCode)) {
    return NextResponse.json({ error: "Enter a valid five-digit pickup ZIP code to check washer availability." }, { status: 400 });
  }
  if (!["wash-fold", "mixed"].includes(serviceType)) {
    return NextResponse.json({
      date,
      timezone: "America/Chicago",
      message: "This laundry service requires a custom quote before pickup availability can be confirmed.",
      windows: [],
    });
  }

  try {
    const admin = createAdminClient();
    const isTest = process.env.STRIPE_ENVIRONMENT?.trim().toLowerCase() === "sandbox";
    const { data, error } = await admin.rpc("wm_get_pickup_window_availability_for_request", {
      p_pickup_date: date,
      p_postal_code: postalCode,
      p_service_type: serviceType,
      p_is_test: isTest,
    });
    if (error) {
      console.error("WashMate request-specific pickup availability lookup failed", error.code);
      return NextResponse.json({ error: "Pickup availability is temporarily unavailable." }, { status: 503 });
    }

    const slots = (data ?? []) as Array<{
      window_start: string;
      window_end: string;
      remaining_capacity: number;
      available: boolean;
      eligible_washer_count: number;
    }>;
    const hasEligibleWasher = slots.some((slot) => Number(slot.eligible_washer_count) > 0);
    const hasAvailableWindow = slots.some((slot) => slot.available);
    const message = !hasEligibleWasher
      ? "No washer is currently verified and available for this ZIP code, service, and date."
      : !hasAvailableWindow
        ? "No pickup windows remain available for this date. Please choose another date."
        : null;

    return NextResponse.json({
      date,
      timezone: "America/Chicago",
      message,
      windows: slots.map((slot) => ({
        start: slot.window_start.slice(0, 5),
        end: slot.window_end.slice(0, 5),
        remaining: Number(slot.remaining_capacity),
        eligible: Number(slot.eligible_washer_count) > 0,
        available: Boolean(slot.available),
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Pickup availability is temporarily unavailable." }, { status: 503 });
  }
}