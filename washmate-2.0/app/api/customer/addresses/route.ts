import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { checkWashMateServiceArea } from "@/lib/service-area";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to save an address." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const recipient_name = String(body.recipient_name ?? "").trim().slice(0, 160);
  const address_line1 = String(body.address_line1 ?? "").trim().slice(0, 180);
  const city = String(body.city ?? "").trim().slice(0, 100);
  const state = String(body.state ?? "").trim().toUpperCase();
  const postal_code = String(body.postal_code ?? "").trim();
  const phone = String(body.phone ?? "").trim().slice(0, 40);
  if (!recipient_name || !address_line1 || !city || !["MO","KS"].includes(state) || !/^\d{5}$/.test(postal_code)) {
    return NextResponse.json({ error: "Enter a name, street, city, Missouri or Kansas, and a five-digit ZIP code." }, { status: 400 });
  }
  const serviceArea = checkWashMateServiceArea(postal_code);
  if (!serviceArea.ok) return NextResponse.json({ error: serviceArea.reason === "configuration_missing" ? "WashMate service-area ZIP codes are not configured yet." : "WashMate is not serving that ZIP code yet.", code: serviceArea.reason }, { status: serviceArea.reason === "configuration_missing" ? 503 : 422 });
  const is_default = body.is_default === true;
  if (is_default) {
    const { error: clearError } = await supabase.from("customer_addresses").update({ is_default: false }).eq("customer_id", user.id);
    if (clearError) return NextResponse.json({ error: "We couldn't update your default address." }, { status: 500 });
  }
  const { data, error: insertError } = await supabase.from("customer_addresses").insert({
    customer_id: user.id, label: String(body.label ?? "Home").trim().slice(0, 60) || "Home",
    recipient_name, phone: phone || null, address_line1, address_line2: String(body.address_line2 ?? "").trim().slice(0, 80) || null,
    city, state, postal_code, delivery_instructions: String(body.delivery_instructions ?? "").trim().slice(0, 1000) || null, is_default,
  }).select("id,label,recipient_name,phone,address_line1,address_line2,city,state,postal_code,delivery_instructions,is_default").single();
  if (insertError) {
    console.error("WashMate saved address insert failed", insertError.message);
    return NextResponse.json({ error: "We couldn't save that address." }, { status: 500 });
  }
  return NextResponse.json({ address: data });
}

export async function PATCH(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to update an address." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.id ?? "");
  if (!id) return NextResponse.json({ error: "Choose an address." }, { status: 400 });
  const { data: ownedAddress, error: ownershipError } = await supabase.from("customer_addresses").select("id").eq("id", id).eq("customer_id", user.id).maybeSingle();
  if (ownershipError || !ownedAddress) return NextResponse.json({ error: "That saved address was not found in your account." }, { status: 404 });
  if (body.is_default === true) {
    const { error: clearError } = await supabase.from("customer_addresses").update({ is_default: false }).eq("customer_id", user.id);
    if (clearError) return NextResponse.json({ error: "We couldn't update your default address." }, { status: 500 });
  }
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.is_default === "boolean") updates.is_default = body.is_default;
  const allowed = ["label","recipient_name","phone","address_line1","address_line2","city","state","postal_code","delivery_instructions"] as const;
  const limits: Record<string, number> = { label:60, recipient_name:160, phone:40, address_line1:180, address_line2:80, city:100, state:2, postal_code:5, delivery_instructions:1000 };
  for (const key of allowed) {
    if (body[key] !== undefined) updates[key] = String(body[key] ?? "").trim().slice(0, limits[key]) || null;
  }
  if (updates.state !== undefined && !["MO","KS"].includes(String(updates.state))) return NextResponse.json({ error: "State must be Missouri or Kansas." }, { status: 400 });
  if (updates.postal_code !== undefined && !/^\d{5}$/.test(String(updates.postal_code))) return NextResponse.json({ error: "ZIP code must contain five digits." }, { status: 400 });
  if (updates.postal_code !== undefined) {
    const serviceArea = checkWashMateServiceArea(updates.postal_code);
    if (!serviceArea.ok) return NextResponse.json({ error: serviceArea.reason === "configuration_missing" ? "WashMate service-area ZIP codes are not configured yet." : "WashMate is not serving that ZIP code yet.", code: serviceArea.reason }, { status: serviceArea.reason === "configuration_missing" ? 503 : 422 });
  }
  const { error: updateError } = await supabase.from("customer_addresses").update(updates).eq("id", id).eq("customer_id", user.id);
  if (updateError) return NextResponse.json({ error: "We couldn't update that address." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to remove an address." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.id ?? "");
  if (!id) return NextResponse.json({ error: "Choose an address." }, { status: 400 });
  const { error: deleteError } = await supabase.from("customer_addresses").delete().eq("id", id).eq("customer_id", user.id);
  if (deleteError) return NextResponse.json({ error: "We couldn't remove that address." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
