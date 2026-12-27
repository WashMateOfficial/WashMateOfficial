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
  const admin = createAdminClient();
  const { data, error } = await admin.from("square_commission_settings")
    .select("commission_rate_bps,version,updated_at").eq("singleton", true).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Commission settings are unavailable." }, { status: 500 });
  return NextResponse.json({ commissionRateBps: data.commission_rate_bps, version: data.version, updatedAt: data.updated_at });
}

export async function PUT(request: Request) {
  const context = await adminContext(request);
  if ("error" in context) return context.error;
  return NextResponse.json({
    error: "Percentage-based commission settings are retired for new WashMate orders. New orders use fixed per-bag washer compensation.",
  }, { status: 409 });
}
