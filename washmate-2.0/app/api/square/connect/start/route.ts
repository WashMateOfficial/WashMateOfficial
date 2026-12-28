import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    error: "Square onboarding is retired. WashMate uses Stripe Connect for new washer payouts.",
    replacement: "/washer/stripe-onboarding",
  }, { status: 410 });
}
