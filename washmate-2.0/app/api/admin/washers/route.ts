import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorize(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const { data: profile, error: profileError } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") {
    return { response: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  }
  return { user };
}

export async function GET(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const admin = createAdminClient();
    const { data, error } = await admin.from("washer_applications")
      .select("id,user_id,first_name,last_name,email,phone,city,state,postal_code,availability,equipment,experience,application_status,screening_status,authorization_version,authorized_name,authorized_at,authorization_revoked_at,screening_vendor,screening_reference,screening_completed_at,training_version,training_completed_at,quiz_score,quiz_passed_at,business_disclosure_version,business_disclosure_accepted_at,business_disclosure_accepted_name,driver_license_object_path,driver_license_uploaded_at,machine_photo_object_path,uses_partner_laundromat,partner_laundromat_id,review_notes,reviewed_at,provisional_clearance_until,provisional_clearance_reason,provisional_clearance_approved_at,provisional_identity_reviewed_at,created_at")
      .order("created_at", { ascending: true });
    if (error) throw error;

    const applications = await Promise.all((data ?? []).map(async (row) => {
      const { count: trainingSlidesCompleted, error: trainingCountError } = await admin.from("washer_training_slide_progress")
        .select("id", { count: "exact", head: true }).eq("user_id", row.user_id).eq("training_version", "washmate-wash-fold-basics-v2");
      if (trainingCountError) throw trainingCountError;
      const [license, machine, partnerAccess] = await Promise.all([
        row.driver_license_object_path
          ? admin.storage.from("washer-verification-documents").createSignedUrl(row.driver_license_object_path, 300)
          : Promise.resolve({ data: null }),
        row.machine_photo_object_path
          ? admin.storage.from("washer-verification-documents").createSignedUrl(row.machine_photo_object_path, 300)
          : Promise.resolve({ data: null }),
        row.uses_partner_laundromat && row.partner_laundromat_id
          ? admin.from("washer_laundromat_access").select("status").eq("provider_id", row.user_id).eq("partner_id", row.partner_laundromat_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      return {
        ...row,
        training_slides_completed: trainingSlidesCompleted ?? 0,
        partner_access_approved: partnerAccess.data?.status === "approved",
        driver_license_url: license.data?.signedUrl ?? null,
        machine_photo_url: machine.data?.signedUrl ?? null,
        driver_license_object_path: undefined,
        machine_photo_object_path: undefined,
      };
    }));
    return NextResponse.json({ applications });
  } catch (error) {
    console.error("Washer admin queue failed:", error);
    return NextResponse.json({ error: "Washer applications could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const body = await request.json().catch(() => null);
    const applicationId = typeof body?.applicationId === "string" ? body.applicationId : "";
    const action = typeof body?.action === "string" ? body.action : "";
    if (!/^[0-9a-f-]{36}$/i.test(applicationId)) {
      return NextResponse.json({ error: "Select a valid washer application." }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: application, error: lookupError } = await admin.from("washer_applications")
      .select("id,user_id,application_status,screening_status,authorization_version,authorized_at,authorization_revoked_at,training_completed_at,quiz_score,quiz_passed_at,business_disclosure_version,business_disclosure_accepted_at,driver_license_object_path,machine_photo_object_path,uses_partner_laundromat,partner_laundromat_id")
      .eq("id", applicationId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!application) return NextResponse.json({ error: "Washer application not found." }, { status: 404 });

    const now = new Date().toISOString();
    if (action === "approve_provisional") {
      const reason = String(body?.reason ?? "").trim().slice(0, 1000);
      const durationDays = Number(body?.durationDays);
      if (body?.manualIdentityReviewed !== true) {
        return NextResponse.json({ error: "Confirm that you personally reviewed the applicant's identity document before granting provisional clearance." }, { status: 400 });
      }
      if (reason.length < 20) {
        return NextResponse.json({ error: "Enter a specific reason of at least 20 characters for this temporary founding-washer exception." }, { status: 400 });
      }
      if (![7, 14].includes(durationDays)) {
        return NextResponse.json({ error: "Choose a 7-day or 14-day provisional period." }, { status: 400 });
      }
      const { data: expiresAt, error } = await admin.rpc("wm_grant_provisional_washer_clearance", {
        p_application_id: applicationId,
        p_admin_user_id: auth.user.id,
        p_reason: reason,
        p_duration_days: durationDays,
      });
      if (error) {
        return NextResponse.json({ error: error.message || "Provisional approval could not be recorded." }, { status: 409 });
      }
      return NextResponse.json({ ok: true, provisional: true, expiresAt });
    }

    if (action === "under_review") {
      const { error } = await admin.from("washer_applications").update({
        application_status: "under_review", reviewed_by: auth.user.id, reviewed_at: now,
        review_notes: String(body?.notes ?? "").slice(0, 2000) || null,
      }).eq("id", applicationId);
      if (error) throw error;
      await admin.from("provider_applications").update({ status: "under_review", reviewer_id: auth.user.id, reviewed_at: now }).eq("user_id", application.user_id).in("status", ["pending", "under_review"]);
      return NextResponse.json({ ok: true });
    }

    if (action === "screening_clear") {
      const vendor = String(body?.screeningVendor ?? "").trim().slice(0, 100);
      const reference = String(body?.screeningReference ?? "").trim().slice(0, 160);
      if (!application.authorized_at || application.authorization_revoked_at) {
        return NextResponse.json({ error: "The applicant must complete valid screening disclosure and authorization before a result can be recorded." }, { status: 409 });
      }
      if (!vendor || !reference) return NextResponse.json({ error: "Enter the screening provider and its report/reference ID." }, { status: 400 });
      const { error } = await admin.from("washer_applications").update({
        screening_status: "clear", screening_vendor: vendor, screening_reference: reference,
        screening_completed_at: now, reviewed_by: auth.user.id, reviewed_at: now,
      }).eq("id", applicationId);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    if (action === "reject") {
      const notes = String(body?.notes ?? "").trim().slice(0, 2000);
      if (!notes) return NextResponse.json({ error: "Add a reason for the application decision." }, { status: 400 });
      const { error } = await admin.from("washer_applications").update({
        application_status: "rejected", review_notes: notes, reviewed_by: auth.user.id, reviewed_at: now,
      }).eq("id", applicationId);
      if (error) throw error;
      await admin.from("provider_applications").update({ status: "rejected", review_notes: notes, reviewer_id: auth.user.id, reviewed_at: now }).eq("user_id", application.user_id);
      return NextResponse.json({ ok: true });
    }

    if (action === "approve" || action === "graduate") {
      const { data: slideProgress, error: slideProgressError } = await admin.from("washer_training_slide_progress")
        .select("slide_id").eq("user_id", application.user_id).eq("training_version", "washmate-wash-fold-basics-v2");
      if (slideProgressError) throw slideProgressError;
      const requiredSlides = ["sorting", "fabric-care", "washing", "drying-folding", "quality-control", "customer-care"];
      const completedSlides = new Set((slideProgress ?? []).map((row) => row.slide_id));
      const readingCourseComplete = requiredSlides.every((slideId) => completedSlides.has(slideId));
      const missing = [
        !application.authorized_at || application.authorization_revoked_at ? "valid background-check authorization" : null,
        application.screening_status !== "clear" ? "a clear completed background-screening result" : null,
        !readingCourseComplete ? "all six verified reading-course slides" : null,
        !application.quiz_passed_at || Number(application.quiz_score ?? 0) < 80 ? "passed training quiz (80% or higher)" : null,
        application.business_disclosure_version !== "washmate-provider-disclosure-v1" || !application.business_disclosure_accepted_at ? "accepted, legally reviewed washer business disclosure (draft acceptance is not sufficient)" : null,
        !application.driver_license_object_path ? "driver's-license verification document" : null,
        !application.machine_photo_object_path && !application.uses_partner_laundromat ? "machine photo or approved partner laundromat selection" : null,
      ].filter(Boolean);
      if (application.uses_partner_laundromat) {
        const partnerLaundromatId = application.partner_laundromat_id;
        if (!partnerLaundromatId) missing.push("selected partner laundromat");
        else {
          const { data: access, error: accessError } = await admin.from("washer_laundromat_access")
            .select("id").eq("provider_id", application.user_id)
            .eq("partner_id", partnerLaundromatId).eq("status", "approved").maybeSingle();
          if (accessError) throw accessError;
          if (!access) missing.push("approved access from the selected partner laundromat");
        }
      }
      if (missing.length) {
        return NextResponse.json({ error: "Approval is blocked. Complete: " + missing.join("; ") + "." }, { status: 409 });
      }
      const { error: applicationError } = await admin.from("washer_applications").update({
        application_status: "approved", reviewed_by: auth.user.id, reviewed_at: now,
      }).eq("id", applicationId);
      if (applicationError) throw applicationError;
      const { error: providerError } = await admin.from("provider_applications").update({
        status: "approved", reviewer_id: auth.user.id, reviewed_at: now,
      }).eq("user_id", application.user_id);
      if (providerError) throw providerError;
      const { error: profileError } = await admin.from("profiles").update({ role: "provider" }).eq("id", application.user_id);
      if (profileError) throw profileError;
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported washer review action." }, { status: 400 });
  } catch (error) {
    console.error("Washer application review failed:", error);
    return NextResponse.json({ error: "Washer application could not be updated." }, { status: 500 });
  }
}
