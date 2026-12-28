import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  return NextResponse.json({
    error: "This legacy payment endpoint is retired. Use the secure Stripe checkout link in your WashMate account.",
    code: "legacy_checkout_endpoint_retired",
  }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
