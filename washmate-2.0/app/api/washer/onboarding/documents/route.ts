import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const { user, error } = await createRequestClient(request);
    if (error || !user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    const form = await request.formData();
    const kind = String(form.get("kind") ?? "");
    const file = form.get("file");
    if (!(file instanceof File) || !["license", "machine"].includes(kind)) {
      return NextResponse.json({ error: "Choose a supported document or machine photo." }, { status: 400 });
    }
    const allowed = kind === "license"
      ? ["image/jpeg", "image/png", "application/pdf"]
      : ["image/jpeg", "image/png"];
    if (!allowed.includes(file.type) || file.size < 1 || file.size > 8 * 1024 * 1024) {
      return NextResponse.json({ error: "Use a JPG, PNG, or PDF driver's-license document, or a JPG/PNG machine photo, up to 8 MB." }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: application, error: applicationError } = await admin.from("washer_applications")
      .select("id,application_status").eq("user_id", user.id).maybeSingle();
    if (applicationError) throw applicationError;
    if (!application || application.application_status === "rejected") {
      return NextResponse.json({ error: "An active washer application is required." }, { status: 403 });
    }

    const extension = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
    const objectPath = `${user.id}/${kind}/${randomUUID()}.${extension}`;
    const bytes = Buffer.from(await file.arrayBuffer());
    const { error: uploadError } = await admin.storage.from("washer-verification-documents").upload(objectPath, bytes, {
      contentType: file.type,
      upsert: false,
      cacheControl: "3600",
    });
    if (uploadError) throw uploadError;

    const update = kind === "license"
      ? { driver_license_object_path: objectPath, driver_license_uploaded_at: new Date().toISOString() }
      : { machine_photo_object_path: objectPath };
    const { error: updateError } = await admin.from("washer_applications").update(update).eq("id", application.id);
    if (updateError) {
      await admin.storage.from("washer-verification-documents").remove([objectPath]);
      throw updateError;
    }

    return NextResponse.json({ ok: true, kind, uploaded: true });
  } catch (error) {
    console.error("Washer onboarding document upload failed:", error);
    return NextResponse.json({ error: "The document could not be uploaded securely. Please try again." }, { status: 500 });
  }
}
