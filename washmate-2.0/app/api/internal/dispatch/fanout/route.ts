import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWashMateEmail } from "@/lib/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Broadcast = {
  id: string; order_id: string; washer_id: string; washer_email: string;
  pickup_zip: string | null; service_type: string | null;
  estimated_weight_lbs: number | null; estimated_bag_count: number | null;
  requested_pickup_window_start: string | null; requested_pickup_window_end: string | null;
  email_attempts: number; push_attempts: number;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

export async function POST(request: Request) {
  const secret = process.env.DISPATCH_WORKER_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const db = createAdminClient();
  const { data: rows, error } = await db.from("washer_order_broadcasts")
    .select("id,order_id,washer_id,washer_email,pickup_zip,service_type,estimated_weight_lbs,estimated_bag_count,requested_pickup_window_start,requested_pickup_window_end,email_attempts,push_attempts")
    .or("email_status.eq.pending,email_status.eq.failed,push_status.eq.pending,push_status.eq.failed")
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) return NextResponse.json({ error: "Could not load dispatch outbox." }, { status: 500 });

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.WASHMATE_FROM_EMAIL;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  let emailSent = 0, emailFailed = 0, pushSent = 0, pushFailed = 0;

  for (const row of (rows ?? []) as Broadcast[]) {
    const dispatchUrl = new URL("/washer/dispatch", siteUrl || new URL(request.url).origin).toString();
    const details = [
      row.pickup_zip ? `Pickup area: ZIP ${row.pickup_zip}` : "Pickup area: Kansas City metro",
      row.estimated_bag_count ? `Estimated bags: ${row.estimated_bag_count}` : null,
      row.estimated_weight_lbs ? `Estimated weight: ${Number(row.estimated_weight_lbs).toFixed(1)} lb` : null,
      row.service_type ? `Service: ${row.service_type}` : null,
      row.requested_pickup_window_start ? `Requested pickup: ${new Date(row.requested_pickup_window_start).toLocaleString("en-US", { timeZone: "America/Chicago" })}` : null,
    ].filter(Boolean) as string[];

    const [{ data: current }, { data: orderState }, { data: paymentState }] = await Promise.all([
      db.from("washer_order_broadcasts").select("email_status,push_status").eq("id", row.id).maybeSingle(),
      db.from("orders").select("provider_id,status,is_test").eq("id", row.order_id).maybeSingle(),
      db.from("payments").select("status,payment_provider,provider_id,is_test").eq("order_id", row.order_id).maybeSingle(),
    ]);

    // Keep unpaid orders dormant in the durable outbox; a later scheduled run
    // will deliver only after the Stripe webhook confirms payment.
    if (orderState && !orderState.provider_id && orderState.status !== "pickup_scheduled") continue;
    if (orderState && !orderState.provider_id
      && (paymentState?.status !== "succeeded" || paymentState.payment_provider !== "stripe"
        || paymentState.provider_id !== null
        || Boolean(paymentState.is_test) !== Boolean(orderState.is_test))) continue;

    // Never send stale alerts after assignment/closure. Test fixtures stay local
    // to staging and must not send email or push notifications outside the test system.
    if (!orderState || orderState.provider_id
      || ["cancelled","refunded","completed","delivered"].includes(orderState.status)) {
      await db.from("washer_order_broadcasts").update({
        claimed_at: new Date().toISOString(),
        email_status: current?.email_status === "sent" ? "sent" : "skipped",
        push_status: current?.push_status === "sent" ? "sent" : "skipped",
        updated_at: new Date().toISOString(),
      }).eq("id", row.id);
      continue;
    }
    if (orderState.is_test === true) {
      await db.from("washer_order_broadcasts").update({
        email_status: "skipped", push_status: "skipped",
        last_error: "Staging test order: external washer notifications suppressed.",
        updated_at: new Date().toISOString(),
      }).eq("id", row.id);
      continue;
    }

    if (current?.email_status === "pending" || current?.email_status === "failed") {
      if (!apiKey || !from) {
        await db.from("washer_order_broadcasts").update({
          email_status: "pending",
          last_error: "Email provider is not configured. Set RESEND_API_KEY and WASHMATE_FROM_EMAIL.",
          updated_at: new Date().toISOString(),
        }).eq("id", row.id);
        emailFailed++;
      } else if (row.email_attempts >= 8) {
        // Leave the failed record visible for administrator follow-up.
        emailFailed++;
      } else {
        try {
          const emailResult = await sendWashMateEmail({
            to: row.washer_email,
            subject: "New WashMate order available — first washer to claim gets it",
            text: [
              "A new WashMate order is available to every approved washer.",
              "The first approved washer to claim it receives the assignment.",
              ...details,
              "",
              "Open your WashMate dispatch board to review and claim it:",
              dispatchUrl,
              "",
              "The customer's full pickup address is shown only after you successfully claim the order.",
            ].join("\n"),
            html: `<h2>New WashMate order available</h2><p>This order was sent to every approved washer. The first washer to successfully claim it receives the assignment.</p><ul>${details.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><a href="${dispatchUrl}">Open dispatch board</a></p><p>The full pickup address is revealed only to the washer who successfully claims the order.</p>`,
            idempotencyKey: `washer-order-available/${row.id}`,
          });
          if (!emailResult.ok) throw new Error(emailResult.error);
          await db.from("washer_order_broadcasts").update({
            email_status: "sent", email_attempts: row.email_attempts + 1,
            sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString(),
          }).eq("id", row.id);
          emailSent++;
        } catch (err) {
          await db.from("washer_order_broadcasts").update({
            email_status: "failed", email_attempts: row.email_attempts + 1,
            last_error: err instanceof Error ? err.message.slice(0, 500) : "Email delivery failed",
            updated_at: new Date().toISOString(),
          }).eq("id", row.id);
          emailFailed++;
        }
      }
    }

    if ((current?.push_status === "pending" || current?.push_status === "failed") && row.push_attempts < 8) {
      const { data: tokens, error: tokenError } = await db.from("washer_push_tokens")
        .select("expo_push_token").eq("washer_id", row.washer_id).eq("enabled", true);
      if (tokenError) {
        await db.from("washer_order_broadcasts").update({
          push_status: "failed", push_attempts: row.push_attempts + 1,
          last_error: tokenError.message.slice(0, 500), updated_at: new Date().toISOString(),
        }).eq("id", row.id);
        pushFailed++;
      } else if (!tokens?.length) {
        await db.from("washer_order_broadcasts").update({
          push_status: "skipped", updated_at: new Date().toISOString(),
        }).eq("id", row.id);
      } else {
        try {
          const messages = tokens.map((token) => ({
            to: token.expo_push_token, sound: "default",
            title: "New WashMate order available",
            body: `${row.estimated_bag_count ?? "Laundry"} bag(s) · ${row.pickup_zip ? `ZIP ${row.pickup_zip}` : "Kansas City metro"} · First to claim wins`,
            data: { type: "washer_order_available", orderId: row.order_id, url: "/washer/dispatch" },
            priority: "high", channelId: "washmate-orders",
          }));
          const response = await fetch("https://exp.host/--/api/v2/push/send", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(messages),
          });
          if (!response.ok) throw new Error(`Expo Push returned HTTP ${response.status}`);
          const payload = await response.json() as { data?: Array<{ status?: string; message?: string }> };
          const rejected = (payload.data ?? []).filter((item) => item.status === "error");
          if (rejected.length) throw new Error(rejected.map((item) => item.message ?? "Push rejected").join("; ").slice(0, 450));
          await db.from("washer_order_broadcasts").update({
            push_status: "sent", push_attempts: row.push_attempts + 1,
            updated_at: new Date().toISOString(),
          }).eq("id", row.id);
          pushSent++;
        } catch (err) {
          await db.from("washer_order_broadcasts").update({
            push_status: "failed", push_attempts: row.push_attempts + 1,
            last_error: err instanceof Error ? err.message.slice(0, 500) : "Push delivery failed",
            updated_at: new Date().toISOString(),
          }).eq("id", row.id);
          pushFailed++;
        }
      }
    }
  }

  return NextResponse.json({
    ok: true, processed: rows?.length ?? 0,
    emailSent, emailFailed, pushSent, pushFailed,
    note: "The outbox is durable; call this endpoint on a schedule to retry failures.",
  });
}
