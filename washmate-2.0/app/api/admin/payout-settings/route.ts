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
  try {
    const body = await request.json();
    const nextRate = Number(body.commissionRateBps);
    if (!Number.isSafeInteger(nextRate) || nextRate < 0 || nextRate > 9000) {
      return NextResponse.json({ error: "Commission must be a whole basis-point value between 0 and 9000." }, { status: 400 });
    }
    const admin = createAdminClient();
    const { data: current, error: readError } = await admin.from("square_commission_settings")
      .select("commission_rate_bps,version").eq("singleton", true).maybeSingle();
    if (readError || !current) return NextResponse.json({ error: "Current commission setting could not be read." }, { status: 500 });
    const { error: updateError } = await admin.from("square_commission_settings").update({
      commission_rate_bps: nextRate,
      version: current.version + 1,
      updated_by: context.user.id,
      updated_at: new Date().toISOString(),
    }).eq("singleton", true).eq("version", current.version);
    if (updateError) return NextResponse.json({ error: "Commission setting could not be saved." }, { status: 500 });
    const { error: auditError } = await admin.from("square_commission_audit").insert({
      previous_rate_bps: current.commission_rate_bps,
      new_rate_bps: nextRate,
      changed_by: context.user.id,
    });
    if (auditError) return NextResponse.json({ error: "Commission was updated, but the audit record could not be saved. Contact support before further changes." }, { status: 500 });
    return NextResponse.json({ success: true, commissionRateBps: nextRate, version: current.version + 1 });
  } catch {
    return NextResponse.json({ error: "Commission setting could not be updated." }, { status: 400 });
  }
}
