import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, supabase, error } = await createRequestClient(request);
  if (error || !user) return NextResponse.json({ error: "Please sign in to view this receipt." }, { status: 401 });
  const { id } = await context.params;
  const { data: receipt, error: receiptError } = await supabase
    .from("customer_receipts")
    .select("storage_path")
    .eq("id", id)
    .eq("customer_id", user.id)
    .maybeSingle();
  if (receiptError || !receipt?.storage_path) return NextResponse.json({ error: "Receipt not found." }, { status: 404 });
  const admin = createAdminClient();
  const { data, error: signedUrlError } = await admin.storage
    .from("washmate-customer-receipts")
    .createSignedUrl(receipt.storage_path, 120);
  if (signedUrlError || !data?.signedUrl) return NextResponse.json({ error: "Receipt file is temporarily unavailable." }, { status: 503 });
  return NextResponse.redirect(data.signedUrl, 302);
}
