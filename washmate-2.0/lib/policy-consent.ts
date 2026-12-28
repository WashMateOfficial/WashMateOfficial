import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

export const CURRENT_POLICY_VERSIONS = {
  terms: "draft-2026-12-28-v1",
  privacy: "draft-2026-12-28-v1",
  refunds: "draft-2026-12-28-v1",
} as const;

/** Both flags must be explicitly enabled after counsel-approved policies are published. */
export const POLICY_CONSENT_ENABLED =
  process.env.WASHMATE_POLICY_CONSENT_ENABLED === "true" &&
  process.env.WASHMATE_POLICY_DOCUMENTS_PUBLISHED === "true";

export class PolicyConsentRequiredError extends Error {
  constructor() {
    super("Please review and agree to the current WashMate policies before continuing.");
    this.name = "PolicyConsentRequiredError";
  }
}

type ConsentRow = {
  id: string;
  document_versions: Record<string, unknown> | null;
  accepted_at: string;
};

function hasCurrentVersions(value: Record<string, unknown> | null) {
  if (!value) return false;
  return Object.entries(CURRENT_POLICY_VERSIONS).every(([key, version]) => value[key] === version);
}

export async function getCurrentPolicyConsentStatus(userId: string) {
  if (!POLICY_CONSENT_ENABLED) {
    return { enabled: false, accepted: false, acceptedAt: null as string | null };
  }
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("washmate_policy_consents")
    .select("id,document_versions,accepted_at")
    .eq("user_id", userId)
    .order("accepted_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  const current = ((data ?? []) as ConsentRow[]).find((row) => hasCurrentVersions(row.document_versions));
  return { enabled: true, accepted: Boolean(current), acceptedAt: current?.accepted_at ?? null };
}

export async function requireCurrentPolicyConsent(
  userId: string,
  acceptedInRequest: boolean,
  acceptedFor: "customer_order" | "washer_application",
) {
  if (!POLICY_CONSENT_ENABLED) return;
  const status = await getCurrentPolicyConsentStatus(userId);
  if (status.accepted) return;
  if (acceptedInRequest !== true) throw new PolicyConsentRequiredError();

  const admin = createAdminClient();
  const { error } = await admin.from("washmate_policy_consents").insert({
    user_id: userId,
    document_versions: CURRENT_POLICY_VERSIONS,
    accepted_for: acceptedFor,
    acceptance_statement:
      "I have reviewed and agree to the WashMate Terms of Service, Privacy Policy, and Refund & Cancellation Policy.",
    acceptance_method: "explicit_checkbox",
  });
  if (error) throw error;
}
