import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const token = process.env.SQUARE_ACCESS_TOKEN?.trim();
  const environment = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  const locationId = process.env.SQUARE_LOCATION_ID?.trim();
  if (!token || !locationId || !["sandbox", "production"].includes(environment ?? "")) {
    return NextResponse.json({ configured: false, verified: false, error: "Square server configuration is incomplete." }, { status: 503 });
  }

  const baseUrl = environment === "production"
    ? "https://connect.squareup.com"
    : "https://connect.squareupsandbox.com";

  try {
    const response = await fetch(`${baseUrl}/v2/locations/${encodeURIComponent(locationId)}`, {
      headers: { Authorization: `Bearer ${token}`, "Square-Version": "2026-08-19", Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      return NextResponse.json({ configured: true, environment, verified: false, error: "Square rejected the configured token or location." }, { status: 502 });
    }
    const body = await response.json();
    const location = body.location;
    const locationMatches = location?.id === "LXYPEB06AD4PZ";
    const merchantMatches = location?.merchant_id === "MLQWPNFHJGNJ3";
    return NextResponse.json({
      configured: true,
      environment,
      verified: Boolean(locationMatches && merchantMatches),
      locationMatches,
      merchantMatches,
      locationActive: location?.status === "ACTIVE",
    });
  } catch {
    return NextResponse.json({ configured: true, environment, verified: false, error: "Square connection check could not reach the payment service." }, { status: 502 });
  }
}
