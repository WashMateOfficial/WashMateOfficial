import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user } = await createRequestClient(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const { id } = await context.params;
  const body = await request.json();
  const message = String(body.message ?? "").trim().slice(0, 10000);
  const status = ["open","in_review","awaiting_customer","resolved","closed"].includes(body.status) ? body.status : "in_review";
  const internal = body.internal === true;
  if (!message) return NextResponse.json({ error: "Enter a reply or internal note." }, { status: 400 });
  const { data: ticket, error } = await admin.from("support_tickets").select("id,customer_email,ticket_number,subject").eq("id", id).maybeSingle();
  if (error || !ticket) return NextResponse.json({ error: "Support ticket not found." }, { status: 404 });
  const { error: insertError } = await admin.from("support_messages").insert({
    ticket_id: id, sender_type: "admin", sender_id: user.id, body: message, is_internal: internal,
  });
  if (insertError) return NextResponse.json({ error: "Could not save the reply." }, { status: 500 });
  const { error: updateError } = await admin.from("support_tickets").update({
    status, updated_at: new Date().toISOString(), last_message_at: new Date().toISOString(),
  }).eq("id", id);
  if (updateError) return NextResponse.json({ error: "Reply saved, but ticket status could not be updated." }, { status: 500 });
  let notificationSent = false;
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress = process.env.RESEND_FROM_EMAIL?.trim();
  if (!internal && resendKey && fromAddress) {
    try {
      const notification = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromAddress,
          to: [ticket.customer_email],
          subject: `WashMate support update · Ticket #${ticket.ticket_number}`,
          text: `WashMate has replied to your support ticket: ${ticket.subject}\\n\\n${message}\\n\\nSign in to your WashMate account to view the full support history.`,
        }),
      });
      notificationSent = notification.ok;
      if (!notification.ok) console.error("WashMate customer support email was not accepted", notification.status);
    } catch (notificationError) {
      console.error("WashMate customer support email failed", notificationError);
    }
  }
  return NextResponse.json({ success: true, notificationSent });
}
