import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const date = new URL(request.url).searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Choose a valid pickup date." }, { status: 400 });
  }
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: "Choose a valid pickup date." }, { status: 400 });
  }
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("wm_get_pickup_window_availability", {
      p_pickup_date: date,
    });
    if (error) {
      console.error("WashMate pickup availability lookup failed", error.code);
      return NextResponse.json({ error: "Pickup availability is temporarily unavailable." }, { status: 503 });
    }
    return NextResponse.json({
      date,
      timezone: "America/Chicago",
      windows: (data ?? []).map((slot: { window_start: string; window_end: string; remaining_capacity: number; available: boolean }) => ({
        start: slot.window_start.slice(0, 5),
        end: slot.window_end.slice(0, 5),
        remaining: slot.remaining_capacity,
        available: slot.available,
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Pickup availability is temporarily unavailable." }, { status: 503 });
  }
}
