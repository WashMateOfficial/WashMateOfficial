import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const { data, error } = await admin.from("square_seller_connections")
    .select("merchant_id,location_id,connection_status,token_expires_at,connected_at,last_refreshed_at")
    .eq("provider_id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Connection status is unavailable." }, { status: 500 });
  return NextResponse.json({
    connected: data?.connection_status === "active",
    status: data?.connection_status ?? "not_connected",
    merchantId: data?.merchant_id ?? null,
    locationId: data?.location_id ?? null,
    connectedAt: data?.connected_at ?? null,
    tokenExpiresAt: data?.token_expires_at ?? null,
    lastRefreshedAt: data?.last_refreshed_at ?? null,
  });
}
