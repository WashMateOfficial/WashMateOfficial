import { NextResponse } from "next/server";
import { createRequestClient } from "../../../../lib/supabase/server";
import { createAdminClient } from "../../../../lib/supabase/admin";
import { PolicyConsentRequiredError, requireCurrentPolicyConsent } from "../../../../lib/policy-consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const clean = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);

export async function POST(request: Request) {
  try {
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return NextResponse.json({ error: "Sign in or create a WashMate account before submitting your provider application.", signInRequired: true }, { status: 401 });

    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Complete the application form and try again." }, { status: 400 });
    try {
      await requireCurrentPolicyConsent(user.id, body.policyConsentAccepted === true, "washer_application");
    } catch (consentError) {
      if (consentError instanceof PolicyConsentRequiredError) {
        return NextResponse.json({ error: consentError.message, code: "policy_consent_required" }, { status: 428 });
      }
      throw consentError;
    }
    if (body.backgroundCheckAgreement !== true) {
      return NextResponse.json({ error: "Complete the required provider screening acknowledgment." }, { status: 400 });
    }

    const firstName = clean(body.firstName, 80);
    const lastName = clean(body.lastName, 80);
    const accountEmail = clean(user.email, 254).toLowerCase();
    const submittedEmail = clean(body.email, 254).toLowerCase();
    if (!accountEmail || submittedEmail !== accountEmail) {
      return NextResponse.json({
        error: "Your application email must match the WashMate account you are signed into. Sign out, then sign in or create an account with the email you want associated with this washer application.",
        emailMismatch: true,
      }, { status: 409 });
    }
    // Always bind the application to the authenticated account's verified identity,
    // rather than trusting a separately typed email from the application form.
    const email = accountEmail;
    const phone = clean(body.phone, 40);
    const city = clean(body.city, 100);
    const state = clean(body.state, 40);
    const zip = clean(body.zip, 5);
    const availability = clean(body.availability, 80);
    const experience = clean(body.experience, 2500);
    const equipment = body.equipment && typeof body.equipment === "object" ? body.equipment : {};
    if (!firstName || !lastName || !email.includes("@") || !email.split("@")[1]?.includes(".") || !phone || !city || !state || zip.length !== 5 || !Array.from(zip).every(char => char >= "0" && char <= "9") || !availability) {
      return NextResponse.json({ error: "Complete all required contact, service-area, and availability fields." }, { status: 400 });
    }
    const answers = ["washerDryer", "vehicle", "mobileDevice", "soap"] as const;
    const validAnswers = answers.every(key => ["yes", "no", "plan-to-obtain"].includes(String(equipment[key] ?? "")));
    if (!validAnswers) return NextResponse.json({ error: "Answer each equipment and essentials question." }, { status: 400 });

    // The checkout reservation flow reads washer_applications, while the legacy
    // provider interest workflow reads provider_applications. Keep both records
    // synchronized so a submitted application can never disappear from eligibility.
    const admin = createAdminClient();
    const { data: washerExisting, error: washerLookupError } = await admin.from("washer_applications")
      .select("id,application_status").eq("user_id", user.id).maybeSingle();
    if (washerLookupError) throw washerLookupError;

    let washerApplication = washerExisting;
    if (!washerApplication) {
      const { data: insertedWasher, error: washerInsertError } = await admin.from("washer_applications").insert({
        user_id: user.id,
        first_name: firstName,
        last_name: lastName,
        email,
        phone,
        city,
        state,
        postal_code: zip,
        availability,
        equipment,
        experience: experience || null,
        application_status: "submitted",
        screening_status: "authorization_required",
      }).select("id,application_status").single();
      if (washerInsertError) throw washerInsertError;
      washerApplication = insertedWasher;
    } else {
      // Keep the application record used by washer eligibility current on
      // resubmission, without changing its review or screening decision.
      const { error: washerUpdateError } = await admin.from("washer_applications")
        .update({
          first_name: firstName,
          last_name: lastName,
          email,
          phone,
          city,
          state,
          postal_code: zip,
          availability,
          equipment,
          experience: experience || null,
        })
        .eq("id", washerApplication.id);
      if (washerUpdateError) throw washerUpdateError;
    }

    const { data: providerExisting, error: providerLookupError } = await admin.from("provider_applications")
      .select("id,status").eq("user_id", user.id).order("submitted_at", { ascending: false }).limit(1).maybeSingle();
    if (providerLookupError) throw providerLookupError;

    const description = JSON.stringify({
      application_version: 2,
      service_area: { city, state, zip },
      availability,
      equipment,
      experience,
      background_check_acknowledgment: {
        checked: true,
        text: "Applicant agrees to complete a soft background check if required. This is not formal screening authorization; WashMate must provide any required disclosures and separate authorization before screening.",
        submitted_at: new Date().toISOString(),
      },
    });

    if (providerExisting) {
      if (providerExisting.status === "pending" || providerExisting.status === "under_review") {
        const { error: providerUpdateError } = await admin.from("provider_applications")
          .update({
            business_name: `Independent Washer - ${firstName} ${lastName}`,
            contact_name: `${firstName} ${lastName}`,
            contact_phone: phone,
            contact_email: email,
            description,
          }).eq("id", providerExisting.id);
        if (providerUpdateError) throw providerUpdateError;
      }
    } else {
      const { error: providerInsertError } = await admin.from("provider_applications").insert({
        user_id: user.id,
        business_name: `Independent Washer - ${firstName} ${lastName}`,
        contact_name: `${firstName} ${lastName}`,
        contact_phone: phone,
        contact_email: email,
        description,
        status: "pending",
        submitted_at: new Date().toISOString(),
      });
      if (providerInsertError) throw providerInsertError;
    }

    return NextResponse.json({
      ok: true,
      applicationId: washerApplication.id,
      status: washerApplication.application_status,
      alreadySubmitted: Boolean(washerExisting),
    });
  } catch (error) {
    const diagnostic = error as { name?: unknown; message?: unknown; code?: unknown };
    console.error("WashMate provider application submission failed:", {
      name: typeof diagnostic?.name === "string" ? diagnostic.name.slice(0, 80) : "UnknownError",
      code: typeof diagnostic?.code === "string" ? diagnostic.code.slice(0, 40) : undefined,
      message: typeof diagnostic?.message === "string" ? diagnostic.message.slice(0, 300) : undefined,
    });
    return NextResponse.json({ error: "We could not save your application right now. Please try again or contact WashMate support." }, { status: 500 });
  }
}
