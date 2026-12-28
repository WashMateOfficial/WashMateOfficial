import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptSquareSecret, squareApiBase, squareRequest } from "@/lib/payments/square";

export const runtime = "nodejs";

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  merchant_id: string;
  scopes?: string[];
};
type TokenStatusResponse = { scopes?: string[]; merchant_id?: string; client_id?: string };
type LocationsResponse = { locations?: Array<{ id: string; status?: string; main?: boolean; country?: string; currency?: string }> };

export async function GET(request: Request) {
  // Keep the OAuth return inside the same environment that received the callback.
  // NEXT_PUBLIC_SITE_URL may intentionally point at the customer-facing production site.
  const base = new URL(request.url).origin;
  let redirectPath = "/admin/square";
  const fail = (reason: string) => NextResponse.redirect(new URL(`${redirectPath}?connection=${reason}`, base));
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("error")) return fail("cancelled");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state) return fail("invalid");
    const admin = createAdminClient();
    const stateHash = createHash("sha256").update(state).digest("hex");
    const { data: stateRow, error: stateError } = await admin.from("square_oauth_states")
      .select("provider_id,expires_at,used_at").eq("state_hash", stateHash).maybeSingle();
    if (stateError || !stateRow || stateRow.used_at || new Date(stateRow.expires_at).getTime() <= Date.now()) return fail("expired");
    const { data: ownerProfile } = await admin.from("profiles").select("role").eq("id", stateRow.provider_id).maybeSingle();
    if (ownerProfile?.role !== "admin" && ownerProfile?.role !== "provider") return fail("unauthorized");
    const isPlatformAccount = ownerProfile.role === "admin";
    redirectPath = isPlatformAccount ? "/admin/square" : "/washer/payouts";
    const { data: consumed, error: consumeError } = await admin.from("square_oauth_states")
      .update({ used_at: new Date().toISOString() }).eq("state_hash", stateHash).is("used_at", null)
      .select("provider_id").maybeSingle();
    if (consumeError || !consumed) return fail("replayed");

    const clientId = process.env.SQUARE_APPLICATION_ID;
    const clientSecret = process.env.SQUARE_APPLICATION_SECRET;
    const redirectUri = process.env.SQUARE_OAUTH_REDIRECT_URL;
    if (!clientId || !clientSecret || !redirectUri) return fail("configuration");
    const tokenResponse = await fetch(`${squareApiBase()}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
      cache: "no-store",
    });
    const token = await tokenResponse.json() as TokenResponse & { errors?: unknown[] };
    if (!tokenResponse.ok || !token.access_token || !token.refresh_token || !token.expires_at) return fail("token_exchange_failed");

    // Square's ObtainToken response does not include granted scopes. Introspect
    // the new access token before deciding whether the seller granted permissions.
    let tokenStatus: TokenStatusResponse;
    try {
      tokenStatus = await squareRequest<TokenStatusResponse>("/oauth2/token/status", token.access_token, {
        method: "POST",
        body: JSON.stringify({}),
      });
    } catch {
      return fail("token_status_failed");
    }
    const scopes = Array.isArray(tokenStatus.scopes) ? tokenStatus.scopes : [];
    if (tokenStatus.client_id !== clientId || tokenStatus.merchant_id !== token.merchant_id) {
      return fail("token_identity_mismatch");
    }
    const required = ["MERCHANT_PROFILE_READ", "PAYMENTS_READ", "PAYMENTS_WRITE", ...(isPlatformAccount ? [] : ["PAYMENTS_WRITE_ADDITIONAL_RECIPIENTS"])];
    if (!required.every((scope) => scopes.includes(scope))) {
      await fetch(`${squareApiBase()}/oauth2/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Client ${clientSecret}` },
        body: JSON.stringify({ client_id: clientId, access_token: token.access_token }),
      }).catch(() => undefined);
      return fail("missing_permissions");
    }
    const merchantId = token.merchant_id;
    if (!merchantId) return fail("merchant_lookup_failed");
    const locationResult = await squareRequest<LocationsResponse>("/v2/locations", token.access_token);
    const eligibleLocations = (locationResult.locations ?? []).filter(
      (item) => item.status === "ACTIVE" && item.country === "US" && item.currency === "USD",
    );
    const location = eligibleLocations.find((item) => item.main) ?? eligibleLocations[0];
    if (!location?.id) return fail("us_usd_location_required");

    const { error: saveError } = await admin.from("square_seller_connections").upsert({
      provider_id: consumed.provider_id,
      connection_kind: isPlatformAccount ? "washmate" : "washer",
      merchant_id: merchantId,
      location_id: location.id,
      access_token_ciphertext: encryptSquareSecret(token.access_token),
      refresh_token_ciphertext: encryptSquareSecret(token.refresh_token),
      token_expires_at: token.expires_at,
      scopes,
      connection_status: "active",
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: "provider_id" });
    if (saveError) return fail("save_failed");
    return NextResponse.redirect(new URL(`${redirectPath}?connection=connected`, base));
  } catch {
    return fail("unexpected_error");
  }
}
