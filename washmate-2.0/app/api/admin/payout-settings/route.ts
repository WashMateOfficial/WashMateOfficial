import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";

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
    commissionRateBps: 2000,
    washMateGrossShareBps: 2000,
    contractorShareBps: 8000,
    pickupFeeCents: 599,
    pricingVersion: "washmate_80_20_split_v1",
    message: "The launch split is 80% of the laundry-service subtotal to the washer and 20% gross to WashMate. Separately disclosed distance compensation is passed through to the washer.",
  });
}

export async function PUT(request: Request) {
  const context = await adminContext(request);
  if ("error" in context) return context.error;
  return NextResponse.json({
    error: "The 80/20 launch split is fixed for the initial rollout. Any future rate change requires a reviewed pricing update.",
  }, { status: 409 });
}
