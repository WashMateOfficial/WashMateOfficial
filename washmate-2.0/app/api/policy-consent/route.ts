import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { getCurrentPolicyConsentStatus } from "@/lib/policy-consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await createRequestClient(request);
  if (error || !user) {
    return NextResponse.json({ error: "Sign in to check your WashMate policy acceptance." }, { status: 401 });
  }
  try {
    const status = await getCurrentPolicyConsentStatus(user.id);
    return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
  } catch (caught) {
    console.error("WashMate policy consent status lookup failed:", caught);
    return NextResponse.json({ error: "Policy acceptance status is temporarily unavailable." }, { status: 503 });
  }
}
