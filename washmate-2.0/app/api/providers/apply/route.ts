import { NextResponse } from "next/server";
import { createRequestClient } from "../../../../lib/supabase/server";
import { createAdminClient } from "../../../../lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const clean = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);

export async function POST(request: Request) {
  try {
    const { user, error: authError } = await createRequestClient(request);
    if (authError || !user) return NextResponse.json({ error: "Sign in or create a WashMate account before submitting your provider application.", signInRequired: true }, { status: 401 });

    const body = await request.json().catch(() => null);
    if (!body || body.backgroundCheckAgreement !== true) {
      return NextResponse.json({ error: "Complete the required provider screening acknowledgment." }, { status: 400 });
    }

    const firstName = clean(body.firstName, 80);
    const lastName = clean(body.lastName, 80);
    const email = clean(body.email, 254).toLowerCase();
    const phone = clean(body.phone, 40);
    const city = clean(body.city, 100);
    const state = clean(body.state, 40);
    const zip = clean(body.zip, 5);
    const availability = clean(body.availability, 80);
    const experience = clean(body.experience, 2500);
    const equipment = body.equipment && typeof body.equipment === "object" ? body.equipment : {};
    if (!firstName || !lastName || !/^\S+@\S+\.\S+$/.test(email) || !phone || !city || !state || !/^\d{5}$/.test(zip) || !availability) {
      return NextResponse.json({ error: "Complete all required contact, service-area, and availability fields." }, { status: 400 });
    }
    const answers = ["washerDryer", "vehicle", "mobileDevice", "soap"] as const;
    const validAnswers = answers.every(key => ["yes", "no", "plan-to-obtain"].includes(String(equipment[key] ?? "")));
    if (!validAnswers) return NextResponse.json({ error: "Answer each equipment and essentials question." }, { status: 400 });

    const description = JSON.stringify({
      application_version: 1,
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
    const admin = createAdminClient();
    const { data: existing, error: lookupError } = await admin.from("provider_applications")
      .select("id,status").eq("user_id", user.id).in("status", ["pending", "needs_more_info"])
      .order("submitted_at", { ascending: false }).limit(1).maybeSingle();
    if (lookupError) throw lookupError;

    const application = {
      business_name: `Independent Washer - ${firstName} ${lastName}`,
      contact_name: `${firstName} ${lastName}`,
      contact_phone: phone,
      contact_email: email,
      description,
      status: "pending",
      submitted_at: new Date().toISOString(),
      reviewed_at: null,
      reviewer_id: null,
      review_notes: null,
    };

    const write = existing
      ? await admin.from("provider_applications").update(application).eq("id", existing.id).select("id,status").single()
      : await admin.from("provider_applications").insert({ ...application, user_id: user.id }).select("id,status").single();
    if (write.error) throw write.error;

    return NextResponse.json({ ok: true, applicationId: write.data.id, status: write.data.status });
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
