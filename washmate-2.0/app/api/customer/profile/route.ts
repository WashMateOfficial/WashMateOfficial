import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to load your saved details." }, { status: 401 });

  const [{ data: profile, error: profileError }, { data: addresses, error: addressError }] = await Promise.all([
    supabase.from("profiles").select("full_name,phone").eq("id", user.id).maybeSingle(),
    supabase.from("customer_addresses").select("id,label,recipient_name,phone,address_line1,address_line2,city,state,postal_code,delivery_instructions,is_default").eq("customer_id", user.id).order("is_default", { ascending: false }).order("created_at", { ascending: false }),
  ]);
  if (profileError || addressError) {
    console.error("WashMate customer profile load failed", profileError?.message, addressError?.message);
    return NextResponse.json({ error: "We couldn't load your saved details." }, { status: 500 });
  }
  return NextResponse.json({ profile, addresses: addresses ?? [], email: user.email ?? "" }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const { user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to update your profile." }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const full_name = String(body.full_name ?? "").trim().slice(0, 160);
  const phone = String(body.phone ?? "").trim().slice(0, 40);
  if (!full_name) return NextResponse.json({ error: "Enter your full name." }, { status: 400 });

  // Authenticate with the user's session first, then perform this narrowly-scoped
  // write server-side so profile RLS policies cannot block legitimate self-edits.
  // Only the authenticated user's own name and phone are writable here; role and
  // other privileged profile fields are deliberately excluded.
  const admin = createAdminClient();
  const { error: updateError } = await admin.from("profiles").upsert(
    { id: user.id, full_name, phone, updated_at: new Date().toISOString() },
    { onConflict: "id" },
  );
  if (updateError) {
    console.error("WashMate profile update failed", updateError.message);
    return NextResponse.json({ error: "We couldn't save your profile." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
