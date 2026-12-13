import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function guidedAnswer(message: string) {
  const text = message.toLowerCase();
  if (/refund|money back|charged twice|overcharg/.test(text)) return {
    answer: "I can help you submit a refund request. WashMate staff must review every request first. Nothing is refunded automatically. Choose “Refund request” in the support form and include your order number, requested amount, and reason.",
    handoff: true,
  };
  if (/locked|lockout|can't sign in|cannot sign in|forgot password|reset password|password/.test(text)) return {
    answer: "For account access, open the sign-in page and choose “Forgot password?”. Supabase will email a secure reset link to your registered address. If you no longer have access to that email or the reset link does not work, send Customer Support a message so staff can verify your identity. Never share your password or reset code.",
    handoff: true,
  };
  if (/receipt|invoice|payment proof/.test(text)) return {
    answer: "Sign in to WashMate and open Account → Payment receipts. Receipts are created after a payment is confirmed. If a receipt is missing, send Support your order number—never send full card details.",
    handoff: true,
  };
  if (/pickup|washer|driver|late|order status|where.*order/.test(text)) return {
    answer: "Your pickup and order updates are tied to your WashMate order. Sign in and contact Support with your order number if the status looks incorrect or your pickup window has passed. A team member can review the dispatch record.",
    handoff: true,
  };
  return {
    answer: "I can help with account access, pickup questions, receipts, billing, and complaints. Tell me what happened, or send a support request and WashMate staff will review it. I cannot access customer accounts, change an order, or approve or issue refunds.",
    handoff: true,
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const message = String(body.message ?? "").trim().slice(0, 3000);
    if (message.length < 2) return NextResponse.json({ error: "Enter a question first." }, { status: 400 });
    const forwarded = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const admin = createAdminClient();
    const { data: allowed, error: rateError } = await admin.rpc("wm_consume_support_rate_limit", {
      p_rate_key: await hash("assistant:" + forwarded), p_max_requests: 30,
    });
    if (rateError) throw rateError;
    if (!allowed) return NextResponse.json({ error: "Please wait a little before asking another question." }, { status: 429 });

    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (apiKey) {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL?.trim() || "gpt-4.1-mini",
          temperature: 0.2,
          max_tokens: 300,
          messages: [
            { role: "system", content: "You are WashMate's customer-support assistant. Help only with basic account recovery, booking steps, pickup status guidance, digital receipts, and how to submit a complaint. You cannot access accounts or orders, change account state, cancel orders, approve refunds, initiate refunds, promise compensation, or make binding policy decisions. Every refund request must be reviewed and approved by a human WashMate staff member, then separately issued by staff. Never ask for passwords, one-time codes, full card numbers, or sensitive identity documents. For account lockouts, direct the customer to the secure Forgot password flow and human support if that fails. Be concise, empathetic, and say when a human must help." },
            { role: "user", content: message },
          ],
        }),
      });
      if (response.ok) {
        const result = await response.json();
        const answer = result.choices?.[0]?.message?.content;
        if (typeof answer === "string" && answer.trim()) return NextResponse.json({ answer: answer.trim(), handoff: true, assistant: "ai" });
      } else {
        console.error("WashMate AI assistant request failed", response.status);
      }
    }
    const result = guidedAnswer(message);
    return NextResponse.json({ ...result, assistant: "guided" });
  } catch (error) {
    console.error("WashMate support assistant failed", error);
    return NextResponse.json({ error: "The support assistant is temporarily unavailable. Please use the support form." }, { status: 500 });
  }
}
