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

  const { data: owners, error: ownersError } = await admin.from("profiles")
    .select("id").eq("role", "admin").limit(100);
  if (ownersError || !owners?.length) return NextResponse.json({ error: "Administrator accounts could not be checked." }, { status: 500 });
  const ownerIds = owners.map(owner => owner.id);
  const [{ data: activeConnections, error: activeError }, { data: ownConnection, error: ownError }] = await Promise.all([
    admin.from("square_seller_connections")
      .select("provider_id,merchant_id,location_id,connection_status,token_expires_at,connected_at,last_refreshed_at")
      .in("provider_id", ownerIds).eq("connection_status", "active").limit(2),
    admin.from("square_seller_connections")
      .select("merchant_id,location_id,connection_status,token_expires_at,connected_at,last_refreshed_at")
      .eq("provider_id", user.id).maybeSingle(),
  ]);
  if (activeError || ownError) return NextResponse.json({ error: "Connection status is unavailable." }, { status: 500 });
  if ((activeConnections ?? []).length > 1) {
    return NextResponse.json({ error: "More than one administrator Square connection is active. Revoke the extra connection before accepting payments." }, { status: 409 });
  }
  const active = activeConnections?.[0];
  const data = active ?? ownConnection;
  return NextResponse.json({
    connected: Boolean(active),
    connectedByCurrentUser: active?.provider_id === user.id,
    status: active?.connection_status ?? ownConnection?.connection_status ?? "not_connected",
    merchantId: data?.merchant_id ?? null,
    locationId: data?.location_id ?? null,
    connectedAt: data?.connected_at ?? null,
    tokenExpiresAt: data?.token_expires_at ?? null,
    lastRefreshedAt: data?.last_refreshed_at ?? null,
  });
}
