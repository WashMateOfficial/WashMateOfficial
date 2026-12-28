import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST as issueSquareRefund } from "../../square/route";
import { POST as issueStripeRefund } from "../../stripe/route";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  const { id } = await context.params;
  const { data: refundRequest, error: requestError } = await admin.from("refund_requests")
    .select("payment_id").eq("id", id).maybeSingle();
  if (requestError || !refundRequest) return NextResponse.json({ error: "Refund request was not found." }, { status: 404 });
  const { data: payment, error: paymentError } = await admin.from("payments")
    .select("payment_provider").eq("id", refundRequest.payment_id).maybeSingle();
  if (paymentError || !payment) return NextResponse.json({ error: "The original payment could not be verified." }, { status: 409 });

  const headers = new Headers();
  for (const name of ["authorization", "cookie", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("content-type", "application/json");
  const forwarded = new Request(request.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ refundRequestId: id }),
  });
  if (payment.payment_provider === "stripe") return issueStripeRefund(forwarded);
  if (payment.payment_provider === "square") return issueSquareRefund(forwarded);
  return NextResponse.json({ error: "This payment provider is not supported for refund issuance." }, { status: 409 });
}
