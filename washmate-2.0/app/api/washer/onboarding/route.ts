import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TRAINING_VERSION = "washmate-wash-fold-basics-v1";
const DISCLOSURE_DRAFT_VERSION = "washmate-provider-disclosure-draft-2026-12-22";
const ANSWERS = ["care-label", "sort-colors", "avoid-overload", "follow-care-settings", "clean-folding-surface"];

async function getApplicant(request: Request) {
  const { user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in first." }, { status: 401 }) };
  const admin = createAdminClient();
  const { data: application, error: applicationError } = await admin.from("washer_applications")
    .select("id,user_id,first_name,last_name,application_status,screening_status,training_version,training_completed_at,quiz_score,quiz_attempts,quiz_passed_at,business_disclosure_version,business_disclosure_accepted_at,driver_license_uploaded_at,machine_photo_object_path,uses_partner_laundromat,partner_laundromat_id")
    .eq("user_id", user.id).maybeSingle();
  if (applicationError) throw applicationError;
  if (!application) return { response: NextResponse.json({ error: "Submit your washer application before starting onboarding." }, { status: 404 }) };
  if (application.application_status === "rejected") return { response: NextResponse.json({ error: "This washer application is closed. Contact WashMate support if you need help." }, { status: 403 }) };
  return { user, admin, application };
}

export async function GET(request: Request) {
  try {
    const result = await getApplicant(request);
    if ("response" in result) return result.response;
    const { data: partners, error: partnersError } = await result.admin.from("laundromat_partners")
      .select("id,business_name,address").eq("status", "approved").order("business_name", { ascending: true });
    if (partnersError) throw partnersError;
    return NextResponse.json({
      application: result.application,
      trainingVersion: TRAINING_VERSION,
      disclosureStatus: "draft_requires_legal_review",
      screeningStatus: result.application.screening_status,
      partnerOptions: partners ?? [],
    });
  } catch (error) {
    console.error("Washer onboarding status failed:", error);
    return NextResponse.json({ error: "Washer onboarding could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const result = await getApplicant(request);
    if ("response" in result) return result.response;
    const body = await request.json().catch(() => null);
    const answers = Array.isArray(body?.answers) ? body.answers.map((value: unknown) => String(value)) : [];
    if (answers.length !== ANSWERS.length) {
      return NextResponse.json({ error: "Complete every training quiz question." }, { status: 400 });
    }
    const score = Math.round(answers.reduce((total: number, answer: string, index: number) => total + (answer === ANSWERS[index] ? 20 : 0), 0));
    const passed = score >= 80;
    const typedName = String(body?.typedName ?? "").trim();
    const disclosureAccepted = body?.businessDisclosureAccepted === true;
    if (disclosureAccepted && typedName.toLowerCase() !== `${result.application.first_name} ${result.application.last_name}`.trim().toLowerCase()) {
      return NextResponse.json({ error: "Type your full legal name exactly as shown on your application to record acceptance." }, { status: 400 });
    }

    const usesPartnerLaundromat = body?.usesPartnerLaundromat === true;
    const partnerLaundromatId = typeof body?.partnerLaundromatId === "string" ? body.partnerLaundromatId : "";
    if (usesPartnerLaundromat) {
      if (!/^[0-9a-f-]{36}$/i.test(partnerLaundromatId)) {
        return NextResponse.json({ error: "Choose an approved WashMate partner laundromat." }, { status: 400 });
      }
      const { data: partner, error: partnerError } = await result.admin.from("laundromat_partners")
        .select("id").eq("id", partnerLaundromatId).eq("status", "approved").maybeSingle();
      if (partnerError) throw partnerError;
      if (!partner) {
        return NextResponse.json({ error: "That partner laundromat is not currently available. Refresh the list and choose an approved partner." }, { status: 409 });
      }
    }

    const update: Record<string, unknown> = {
      training_version: TRAINING_VERSION,
      quiz_score: score,
      quiz_attempts: Number(result.application.quiz_attempts ?? 0) + 1,
      training_completed_at: passed ? new Date().toISOString() : null,
      quiz_passed_at: passed ? new Date().toISOString() : null,
      uses_partner_laundromat: usesPartnerLaundromat,
      partner_laundromat_id: usesPartnerLaundromat ? partnerLaundromatId : null,
      updated_at: new Date().toISOString(),
    };
    if (disclosureAccepted) {
      update.business_disclosure_version = DISCLOSURE_DRAFT_VERSION;
      update.business_disclosure_accepted_at = new Date().toISOString();
      update.business_disclosure_accepted_name = typedName;
    }

    const { error } = await result.admin.from("washer_applications").update(update).eq("id", result.application.id);
    if (error) throw error;

    if (usesPartnerLaundromat) {
      const { data: existingAccess, error: accessLookupError } = await result.admin.from("washer_laundromat_access")
        .select("id,status").eq("provider_id", result.user.id)
        .eq("partner_id", partnerLaundromatId).maybeSingle();
      if (accessLookupError) throw accessLookupError;
      if (!existingAccess) {
        const { error: accessInsertError } = await result.admin.from("washer_laundromat_access").insert({
          provider_id: result.user.id,
          partner_id: partnerLaundromatId,
          status: "requested",
          requested_at: new Date().toISOString(),
        });
        if (accessInsertError) throw accessInsertError;
      }
    }

    return NextResponse.json({
      ok: true,
      score,
      passed,
      message: passed ? "Training quiz passed. Your onboarding record has been updated." : "Not quite yet. Review the tutorial and try the quiz again.",
      disclosureStatus: disclosureAccepted ? "draft_recorded_not_approved_for_production" : "not_accepted",
    });
  } catch (error) {
    console.error("Washer onboarding submission failed:", error);
    return NextResponse.json({ error: "Your onboarding progress could not be saved." }, { status: 500 });
  }
}
