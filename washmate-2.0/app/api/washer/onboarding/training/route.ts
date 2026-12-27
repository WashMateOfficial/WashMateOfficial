import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TRAINING_VERSION = "washmate-wash-fold-basics-v2";
const SLIDES = ["sorting", "fabric-care", "washing", "drying-folding", "quality-control", "customer-care"] as const;

export async function GET(request: Request) {
  try {
    const { user, error } = await createRequestClient(request);
    if (error || !user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    const admin = createAdminClient();
    const { data: application, error: applicationError } = await admin.from("washer_applications")
      .select("id,application_status").eq("user_id", user.id).maybeSingle();
    if (applicationError) throw applicationError;
    if (!application || application.application_status === "rejected") {
      return NextResponse.json({ error: "An active washer application is required." }, { status: 403 });
    }
    const { data, error: progressError } = await admin.from("washer_training_slide_progress")
      .select("slide_id,completed_at").eq("user_id", user.id).eq("training_version", TRAINING_VERSION);
    if (progressError) throw progressError;
    const completed = new Set((data ?? []).map((row) => row.slide_id));
    return NextResponse.json({ trainingVersion: TRAINING_VERSION, slides: SLIDES.map((id) => ({ id, completed: completed.has(id) })) });
  } catch (error) {
    console.error("Washer reading-course status failed:", error);
    return NextResponse.json({ error: "Training progress could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { user, error } = await createRequestClient(request);
    if (error || !user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    const admin = createAdminClient();
    const { data: application, error: applicationError } = await admin.from("washer_applications")
      .select("id,application_status").eq("user_id", user.id).maybeSingle();
    if (applicationError) throw applicationError;
    if (!application || application.application_status === "rejected") {
      return NextResponse.json({ error: "An active washer application is required." }, { status: 403 });
    }
    const body = await request.json().catch(() => null);
    const slideId = typeof body?.slideId === "string" ? body.slideId : "";
    const index = SLIDES.indexOf(slideId as (typeof SLIDES)[number]);
    if (index < 0) return NextResponse.json({ error: "Choose a valid training slide." }, { status: 400 });

    const { data: progress, error: progressError } = await admin.from("washer_training_slide_progress")
      .select("slide_id").eq("user_id", user.id).eq("training_version", TRAINING_VERSION);
    if (progressError) throw progressError;
    const completed = new Set((progress ?? []).map((row) => row.slide_id));
    if (completed.has(slideId)) return NextResponse.json({ ok: true, alreadyCompleted: true });
    if (index > 0 && !completed.has(SLIDES[index - 1])) {
      return NextResponse.json({ error: "Complete the previous slide before moving forward." }, { status: 409 });
    }

    const { error: insertError } = await admin.from("washer_training_slide_progress").upsert({
      user_id: user.id, training_version: TRAINING_VERSION, slide_id: slideId,
    }, { onConflict: "user_id,training_version,slide_id" });
    if (insertError) throw insertError;

    const completedCount = completed.size + 1;
    if (completedCount === SLIDES.length) {
      const { error: updateError } = await admin.from("washer_applications").update({
        training_version: TRAINING_VERSION,
        training_completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", application.id);
      if (updateError) throw updateError;
    }
    return NextResponse.json({ ok: true, completedCount, allComplete: completedCount === SLIDES.length });
  } catch (error) {
    console.error("Washer reading-course save failed:", error);
    return NextResponse.json({ error: "Training progress could not be saved." }, { status: 500 });
  }
}
