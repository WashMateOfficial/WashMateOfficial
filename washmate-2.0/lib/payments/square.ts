import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

const API_VERSION = "2026-11-18";
export const squareApiBase = () =>
  process.env.SQUARE_ENVIRONMENT === "production"
    ? "https://connect.squareup.com"
    : "https://connect.squareupsandbox.com";

function encryptionKey(): Buffer {
  const raw = process.env.SQUARE_TOKEN_ENCRYPTION_KEY;
  if (!raw) throw new Error("Square token encryption is not configured.");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("Square token encryption key must be a base64-encoded 32-byte key.");
  return key;
}

export function encryptSquareSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

export function decryptSquareSecret(value: string): string {
  const [ivText, tagText, dataText] = value.split(".");
  if (!ivText || !tagText || !dataText) throw new Error("Stored Square credential is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64"));
  decipher.setAuthTag(Buffer.from(tagText, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64")), decipher.final()]).toString("utf8");
}

export async function squareRequest<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${squareApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Square-Version": API_VERSION,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = Array.isArray(payload?.errors) ? payload.errors[0]?.code : undefined;
    throw new Error(`Square request failed (${response.status}${code ? `, ${code}` : ""}).`);
  }
  return payload as T;
}

export async function getSquareSellerAccessToken(providerId: string): Promise<{
  accessToken: string;
  merchantId: string;
  locationId: string;
}> {
  const admin = createAdminClient();
  const { data: connection, error } = await admin.from("square_seller_connections")
    .select("merchant_id,location_id,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,connection_status,connection_kind,scopes")
    .eq("provider_id", providerId).maybeSingle();
  if (error || !connection || connection.connection_status !== "active") {
    throw new Error("This WashMate account has not connected an active Square account.");
  }

  const expiresAt = new Date(connection.token_expires_at).getTime();
  if (!Number.isFinite(expiresAt)) throw new Error("Square seller authorization must be renewed.");
  if (expiresAt > Date.now() + 10 * 60 * 1000) {
    return {
      accessToken: decryptSquareSecret(connection.access_token_ciphertext),
      merchantId: connection.merchant_id,
      locationId: connection.location_id,
    };
  }

  const clientId = process.env.SQUARE_APPLICATION_ID;
  const clientSecret = process.env.SQUARE_APPLICATION_SECRET;
  if (!clientId || !clientSecret) throw new Error("Square OAuth application credentials are not configured.");
  const refreshToken = decryptSquareSecret(connection.refresh_token_ciphertext);
  const response = await fetch(`${squareApiBase()}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    cache: "no-store",
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token || !token.refresh_token || !token.expires_at) {
    await admin.from("square_seller_connections").update({
      connection_status: "reauthorization_required",
      updated_at: new Date().toISOString(),
    }).eq("provider_id", providerId);
    throw new Error("Square authorization expired. A WashMate administrator must reconnect the company Square account.");
  }
  const { error: saveError } = await admin.from("square_seller_connections").update({
    access_token_ciphertext: encryptSquareSecret(token.access_token),
    refresh_token_ciphertext: encryptSquareSecret(token.refresh_token),
    token_expires_at: token.expires_at,
    scopes: Array.isArray(token.scopes) ? token.scopes : connection.scopes ?? [],
    last_refreshed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("provider_id", providerId);
  if (saveError) throw new Error("Square token refresh could not be saved securely.");
  return { accessToken: token.access_token, merchantId: connection.merchant_id, locationId: connection.location_id };
}


/**
 * Returns the WashMate-owned Square merchant connection.
 * Exactly one administrator Square connection may be active; washer connections
 * remain separate and are never considered for customer checkout or refunds.
 */
export async function getSquarePlatformAccessToken(): Promise<{
  accessToken: string;
  merchantId: string;
  locationId: string;
}> {
  const squareEnvironment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  if (squareEnvironment !== "sandbox" && squareEnvironment !== "production") {
    throw new Error("SQUARE_ENVIRONMENT must be explicitly set to sandbox or production.");
  }
  const applicationId = process.env.SQUARE_APPLICATION_ID?.trim();
  const expectedMerchantId = process.env.SQUARE_PLATFORM_MERCHANT_ID?.trim();
  const expectedLocationId = process.env.SQUARE_PLATFORM_LOCATION_ID?.trim();
  if (!applicationId) {
    throw new Error("WashMate's Square application ID is not configured.");
  }
  if (!expectedMerchantId || !expectedLocationId) {
    throw new Error("WashMate's Square merchant and location identity are not configured.");
  }

  const admin = createAdminClient();
  const { data: activeConnections, error: connectionError } = await admin.from("square_seller_connections")
    .select("provider_id").eq("connection_kind", "washmate").eq("connection_status", "active").limit(2);
  if (connectionError || !activeConnections || activeConnections.length !== 1) {
    throw new Error("WashMate must have exactly one active company Square merchant connection.");
  }
  const { data: owner, error: ownerError } = await admin.from("profiles")
    .select("id").eq("id", activeConnections[0].provider_id).eq("role", "admin").maybeSingle();
  if (ownerError || !owner) {
    throw new Error("The company Square connection must belong to a WashMate administrator.");
  }

  // Only the explicitly tagged WashMate company connection is used here.
  // Washer connections are never considered for customer checkout or refunds.
  const platform = await getSquareSellerAccessToken(owner.id);
  if (platform.merchantId !== expectedMerchantId || platform.locationId !== expectedLocationId) {
    throw new Error("The connected Square account does not match WashMate's configured merchant and location.");
  }
  return platform;
}
