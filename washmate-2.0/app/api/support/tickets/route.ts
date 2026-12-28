import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

async function hash(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const name = String(body.name ?? "").trim().slice(0, 100);
    const email = String(body.email ?? "").trim().toLowerCase().slice(0, 254);
    const subject = String(body.subject ?? "").trim().slice(0, 180);
    const message = String(body.message ?? "").trim().slice(0, 10000);
    const category = String(body.category ?? "general");
    const orderReference = String(body.orderNumber ?? "").trim().slice(0, 40);
    const requestedAmount = body.requestedAmount === "" || body.requestedAmount == null ? null : Math.round(Number(body.requestedAmount) * 100);
    const allowed = ["complaint","order","billing","refund","account","washer","general","other"];
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || subject.length < 3 || message.length < 5 || !allowed.includes(category)) {
      return NextResponse.json({ error: "Please complete your name, valid email, subject, and message." }, { status: 400 });
    }
    if (/\b(?:\d[ -]*?){13,19}\b/.test(message)) {
      return NextResponse.json({ error: "For your security, do not send full payment-card numbers. Remove that information and submit again." }, { status: 400 });
    }
    if (category === "refund" && (!orderReference || !Number.isSafeInteger(requestedAmount) || Number(requestedAmount) <= 0)) {
      return NextResponse.json({ error: "Refund requests need an order number and requested amount." }, { status: 400 });
    }

    const { user } = await createRequestClient(request);
    const admin = createAdminClient();
    const rateKey = await hash("ticket:" + email);
    const { data: allowedRequest, error: rateError } = await admin.rpc("wm_consume_support_rate_limit", {
      p_rate_key: rateKey, p_max_requests: 5,
    });
    if (rateError) throw rateError;
    if (!allowedRequest) return NextResponse.json({ error: "Too many support requests were submitted for this email. Please try again later." }, { status: 429 });

    let order: { id: string; customer_id: string; order_number: number; booking_details: Record<string, unknown> } | null = null;
    if (orderReference) {
      const numericOrder = Number(orderReference.replace(/^WM[-#]?/i, ""));
      if (Number.isSafeInteger(numericOrder) && numericOrder > 0) {
        const result = await admin.from("orders").select("id,customer_id,order_number,booking_details")
          .eq("order_number", numericOrder).maybeSingle();
        if (result.error) throw result.error;
        order = result.data;
      }
    }

    if (category === "refund") {
      if (!order) return NextResponse.json({ error: "We could not match that order number. Check it and try again." }, { status: 404 });
      if (user && order.customer_id !== user.id) return NextResponse.json({ error: "That order is not linked to your account." }, { status: 403 });
      if (!user) {
        const booking = order.booking_details ?? {};
        const contact = (booking.contact ?? {}) as Record<string, unknown>;
        if (String(contact.email ?? "").toLowerCase() !== email) {
          return NextResponse.json({ error: "Sign in with the email used for this order before requesting a refund." }, { status: 403 });
        }
      }
    }

    let payment: { id: string; amount_cents: number; status: string; payment_provider: string; stripe_payment_intent_id: string | null; square_payment_id: string | null } | null = null;
    if (category === "refund" && order) {
      const result = await admin.from("payments").select("id,amount_cents,status,payment_provider,stripe_payment_intent_id,square_payment_id")
        .eq("order_id", order.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (result.error) throw result.error;
      payment = result.data;
      const verifiedSquarePayment = payment?.payment_provider === "square" && !!payment.square_payment_id;
      const verifiedStripePayment = payment?.payment_provider === "stripe" && !!payment.stripe_payment_intent_id;
      if (!payment || !["succeeded","partially_refunded"].includes(payment.status) || (!verifiedSquarePayment && !verifiedStripePayment)) {
        return NextResponse.json({ error: "We could not verify a refundable online payment for that order. Your support message can still be sent as a general billing question." }, { status: 409 });
      }
    }

    const priority = /injur|unsafe|harass|theft|damage|threat/i.test(message) ? "high" : "normal";
    const { data: ticket, error: ticketError } = await admin.from("support_tickets").insert({
      customer_id: user?.id ?? null,
      customer_name: name,
      customer_email: email,
      order_id: order?.id ?? null,
      order_reference: orderReference || null,
      category,
      subject,
      priority,
      source: "web",
    }).select("id,ticket_number").single();
    if (ticketError || !ticket) throw ticketError ?? new Error("Could not create support ticket.");

    const { error: messageError } = await admin.from("support_messages").insert({
      ticket_id: ticket.id, sender_type: "customer", sender_id: user?.id ?? null, body: message,
    });
    if (messageError) throw messageError;

    let refundRequestId: string | null = null;
    if (category === "refund" && order && payment) {
      const { data: reservedRefundId, error: refundError } = await admin.rpc("wm_reserve_refund_request", {
        p_ticket_id: ticket.id, p_payment_id: payment.id, p_order_id: order.id,
        p_customer_id: order.customer_id, p_requested_amount_cents: requestedAmount,
        p_reason: message,
      });
      if (refundError || !reservedRefundId) {
        await admin.from("support_messages").insert({
          ticket_id: ticket.id, sender_type: "system",
          body: "WashMate received your message, but could not reserve the requested refund amount. Staff will need to review this ticket manually.",
        });
        return NextResponse.json({ error: "Your support ticket was saved, but the refund amount could not be reserved. WashMate staff will review ticket #" + ticket.ticket_number + "." , ticketNumber: ticket.ticket_number }, { status: 409 });
      }
      refundRequestId = reservedRefundId;
      const { error: holdError } = await admin.from("contractor_earnings").update({
        status: "held",
        held_reason: "Customer refund request is awaiting human review.",
        updated_at: new Date().toISOString(),
      }).eq("order_id", order.id).in("status", ["pending", "approved", "scheduled"]);
      if (holdError) throw holdError;
      const { error: refundMessageError } = await admin.from("support_messages").insert({
        ticket_id: ticket.id, sender_type: "system",
        body: "Refund request received. It is pending human review. No refund has been issued.",
        metadata: { refund_request_id: refundRequestId },
      });
      if (refundMessageError) throw refundMessageError;
    }
    let notificationSent = false;
    const resendKey = process.env.RESEND_API_KEY?.trim();
    const fromAddress = process.env.RESEND_FROM_EMAIL?.trim();
    if (resendKey && fromAddress) {
      try {
        const notification = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: fromAddress,
            to: [process.env.WASHMATE_SUPPORT_EMAIL?.trim() || "washmate56@gmail.com"],
            subject: `WashMate support ticket #${ticket.ticket_number}: ${subject}`,
            text: `Ticket #${ticket.ticket_number}\\nCategory: ${category}\\nCustomer: ${name} <${email}>\\nOrder: ${orderReference || "Not supplied"}\\n\\n${message}\\n\\nReview in the WashMate admin support inbox.`,
          }),
        });
        notificationSent = notification.ok;
        if (!notification.ok) console.error("WashMate support notification email was not accepted", notification.status);
      } catch (notificationError) {
        console.error("WashMate support notification email failed", notificationError);
      }
    }
    return NextResponse.json({
      success: true, ticketNumber: ticket.ticket_number, ticketId: ticket.id,
      refundRequestId, notificationSent, message: category === "refund"
        ? "Your request is saved for WashMate staff review. No refund is issued until an authorized staff member approves it and separately processes it."
        : "Your message has been saved as a WashMate support ticket.",
    }, { status: 201 });
  } catch (error) {
    console.error("WashMate support ticket creation failed", error);
    return NextResponse.json({ error: "We could not save your support request. Please try again or email washmate56@gmail.com." }, { status: 500 });
  }
}
