import { Resend } from "resend";

type WashMateEmailInput = {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
};

type WashMateEmailResult =
  | { ok: true; id: string | null }
  | { ok: false; error: string };

/**
 * Server-only transactional email sender.
 * Keep RESEND_API_KEY in server environment variables; never expose it to clients.
 */
export async function sendWashMateEmail(input: WashMateEmailInput): Promise<WashMateEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.WASHMATE_FROM_EMAIL?.trim();

  if (!apiKey || !from) {
    return { ok: false, error: "Resend is not configured. Set RESEND_API_KEY and WASHMATE_FROM_EMAIL." };
  }

  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send(
    {
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      html: input.html,
    },
    { idempotencyKey: input.idempotencyKey },
  );

  if (error) {
    return { ok: false, error: error.message };
  }

  return { ok: true, id: data?.id ?? null };
}
