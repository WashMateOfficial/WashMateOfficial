import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = createAdminClient();
  const { data, error } = await admin.from("square_seller_connections")
    .select("merchant_id,location_id,connection_status,token_expires_at,connected_at,last_refreshed_at")
    .eq("provider_id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Connection status is unavailable." }, { status: 500 });
  return NextResponse.json({
    connected: data?.connection_status === "active",
    status: data?.connection_status ?? "not_connected",
    connectedAt: data?.connected_at ?? null,
    tokenExpiresAt: data?.token_expires_at ?? null,
    lastRefreshedAt: data?.last_refreshed_at ?? null,
  });
}
