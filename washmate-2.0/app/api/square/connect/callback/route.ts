import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    error: "Square washer and platform onboarding has been retired. Use Stripe Connect for new WashMate payouts.",
    code: "square_connect_retired",
  }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
