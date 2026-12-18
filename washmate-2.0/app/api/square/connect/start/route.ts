import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { squareApiBase } from "@/lib/payments/square";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { supabase, user } = await createRequestClient(request);
    if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (profile?.role !== "provider" && profile?.role !== "admin") return NextResponse.json({ error: "Only authorized WashMate accounts can connect Square." }, { status: 403 });
    const clientId = process.env.SQUARE_APPLICATION_ID;
    const redirectUri = process.env.SQUARE_OAUTH_REDIRECT_URL;
    if (!clientId || !redirectUri || !process.env.SQUARE_APPLICATION_SECRET || !process.env.SQUARE_TOKEN_ENCRYPTION_KEY) {
      return NextResponse.json({ error: "Square seller connection is not configured yet." }, { status: 503 });
    }
    const state = randomBytes(32).toString("hex");
    const stateHash = createHash("sha256").update(state).digest("hex");
    const admin = createAdminClient();
    const { error } = await admin.from("square_oauth_states").insert({
      state_hash: stateHash,
      provider_id: user.id,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    if (error) throw error;
    const url = new URL("/oauth2/authorize", squareApiBase());
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", [
      "MERCHANT_PROFILE_READ",
      "PAYMENTS_READ",
      "PAYMENTS_WRITE",
      ...(profile.role === "provider" ? ["PAYMENTS_WRITE_ADDITIONAL_RECIPIENTS"] : []),
    ].join(" "));
    url.searchParams.set("state", state);
    return NextResponse.json({ authorizationUrl: url.toString() });
  } catch {
    return NextResponse.json({ error: "We could not start the Square connection. Please try again." }, { status: 500 });
  }
}
