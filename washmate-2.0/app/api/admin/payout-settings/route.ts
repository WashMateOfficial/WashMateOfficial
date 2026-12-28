import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

async function adminContext(request: Request) {
  const { supabase, user } = await createRequestClient(request);
  if (!user) return { error: NextResponse.json({ error: "Sign in first." }, { status: 401 }) };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return { error: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  return { user };
}

export async function GET(request: Request) {
  const context = await adminContext(request);
  if ("error" in context) return context.error;
  return NextResponse.json({
    commissionRateBps: 3500,
    washMateGrossShareBps: 3500,
    contractorShareBps: 6500,
    pickupFeeCents: 599,
    pricingVersion: "washfold_bag_tiers_25_35_45_pickup_5_99_v3",
    message: "Fixed bag pricing is active. WashMate retains 35% of the laundry subtotal; the contractor receives 65% plus the full $5.99 pickup/delivery fee.",
  });
}

export async function PUT(request: Request) {
  const context = await adminContext(request);
  if ("error" in context) return context.error;
  return NextResponse.json({
    error: "Percentage-based commission settings are retired for new WashMate orders. New orders use fixed per-bag washer compensation.",
  }, { status: 409 });
}
