import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSquareSecret, squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Only WashMate administrators can manage the company Square connection." }, { status: 403 });
  const { data: connection, error } = await admin.from("square_seller_connections")
    .select("access_token_ciphertext").eq("provider_id", user.id).eq("connection_kind", "washmate").maybeSingle();
  if (error) return NextResponse.json({ error: "Connection could not be read." }, { status: 500 });
  if (!connection) return NextResponse.json({ success: true });
  const clientId = process.env.SQUARE_APPLICATION_ID;
  const clientSecret = process.env.SQUARE_APPLICATION_SECRET;
  if (!clientId || !clientSecret) return NextResponse.json({ error: "Square revocation is not configured." }, { status: 503 });
  const accessToken = decryptSquareSecret(connection.access_token_ciphertext);
  const revoke = await fetch(`${squareApiBase()}/oauth2/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Client ${clientSecret}` },
    body: JSON.stringify({ client_id: clientId, access_token: accessToken }),
  });
  if (!revoke.ok) return NextResponse.json({ error: "Square could not revoke the seller connection. Please try again." }, { status: 502 });
  const { error: updateError } = await admin.from("square_seller_connections").update({
    connection_status: "revoked",
    access_token_ciphertext: "",
    refresh_token_ciphertext: "",
    updated_at: new Date().toISOString(),
  }).eq("provider_id", user.id).eq("connection_kind", "washmate");
  if (updateError) return NextResponse.json({ error: "The revoked connection status could not be saved." }, { status: 500 });
  return NextResponse.json({ success: true });
}
