import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Square checkout is retired for new WashMate payments.
// Keep historical Square webhook and refund reconciliation routes separate.
export async function POST() {
  return NextResponse.json({
    error: "Square checkout has been retired. Use the current secure Stripe checkout link from your WashMate account.",
    code: "square_checkout_retired",
  }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
