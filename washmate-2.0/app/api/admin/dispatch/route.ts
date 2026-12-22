import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createRequestClient } from "../../../../lib/supabase/server";
import { createAdminClient } from "../../../../lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorize(request: Request) {
  const { supabase, user, error } = await createRequestClient(request);
  if (error || !user) return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("role").eq("id", user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") {
    return { response: NextResponse.json({ error: "Administrator access required." }, { status: 403 }) };
  }
  return { user };
}

function pickupZip(address: unknown): string | null {
  if (!address || typeof address !== "object") return null;
  const record = address as Record<string, unknown>;
  const value = String(record.zip ?? record.postal_code ?? "").trim();
  return /^[0-9]{5}$/.test(value) ? value : null;
}

export async function GET(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const db = createAdminClient();
    const { data: orders, error: ordersError } = await db.from("orders")
      .select("id,order_number,status,customer_id,provider_id,pickup_address,requested_pickup_window_start,requested_pickup_window_end,service_type,load_category,estimated_weight_lbs,estimated_bag_count,total_cents,currency,created_at,booking_details")
      .or("status.eq.pending_payment,and(status.eq.placed,provider_id.is.null)")
      .order("created_at", { ascending: true });
    if (ordersError) throw ordersError;

    const orderIds = (orders ?? []).map(row => row.id);
    const customerIds = [...new Set((orders ?? []).map(row => row.customer_id))];
    const [{ data: paymentRows, error: paymentError }, { data: customerRows, error: customerError }] = await Promise.all([
      orderIds.length ? db.from("payments").select("order_id,status,payment_provider,amount_cents,created_at").in("order_id", orderIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      customerIds.length ? db.from("profiles").select("id,full_name").in("id", customerIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (paymentError) throw paymentError;
    if (customerError) throw customerError;

    const { data: applications, error: applicationError } = await db.from("provider_applications")
      .select("user_id").eq("status", "approved");
    if (applicationError) throw applicationError;
    const approvedIds = [...new Set((applications ?? []).map(row => row.user_id))];
    const { data: washerApps, error: washerAppsError } = approvedIds.length
      ? await db.from("washer_applications").select("user_id,application_status,screening_status,authorized_at,authorization_revoked_at,provisional_clearance_until,provisional_clearance_approved_by,provisional_identity_reviewed_at,provisional_identity_reviewed_by,training_completed_at,quiz_passed_at,quiz_score,driver_license_object_path,machine_photo_object_path,uses_partner_laundromat,partner_laundromat_id").in("user_id", approvedIds).eq("application_status", "approved")
      : { data: [], error: null };
    if (washerAppsError) throw washerAppsError;
    const partnerCandidates = (washerApps ?? []).filter(row => row.uses_partner_laundromat && row.partner_laundromat_id);
    const { data: partnerAccessRows, error: partnerAccessError } = partnerCandidates.length
      ? await db.from("washer_laundromat_access").select("provider_id,partner_id").eq("status", "approved")
        .in("provider_id", partnerCandidates.map(row => row.user_id))
        .in("partner_id", partnerCandidates.map(row => row.partner_laundromat_id))
      : { data: [], error: null };
    if (partnerAccessError) throw partnerAccessError;
    const eligibleWasherIds = (washerApps ?? []).filter(row => {
      const standardClearance = row.screening_status === "clear" && !!row.authorized_at && !row.authorization_revoked_at;
      const provisionalClearance = !!row.provisional_clearance_until
        && new Date(row.provisional_clearance_until).getTime() > Date.now()
        && !!row.provisional_clearance_approved_by
        && !!row.provisional_identity_reviewed_at
        && !!row.provisional_identity_reviewed_by;
      const onboardingComplete = !!row.training_completed_at && !!row.quiz_passed_at
        && Number(row.quiz_score ?? 0) >= 80 && !!row.driver_license_object_path;
      const worksiteReady = row.uses_partner_laundromat
        ? !!row.partner_laundromat_id && (partnerAccessRows ?? []).some(access => access.provider_id === row.user_id && access.partner_id === row.partner_laundromat_id)
        : !!row.machine_photo_object_path;
      return (standardClearance || provisionalClearance) && onboardingComplete && worksiteReady;
    }).map(row => row.user_id);
    const { data: squareRows, error: squareRowsError } = eligibleWasherIds.length
      ? await db.from("square_seller_connections").select("provider_id").in("provider_id", eligibleWasherIds).eq("connection_status", "active")
      : { data: [], error: null };
    if (squareRowsError) throw squareRowsError;
    const squareConnectedIds = [...new Set((squareRows ?? []).map(row => row.provider_id))];

    let providers: Array<{ id: string; name: string; services: string[]; zipCodes: string[]; clearance: string }> = [];
    if (squareConnectedIds.length) {
      const [{ data: profiles, error: profilesError }, { data: services, error: servicesError }] = await Promise.all([
        db.from("profiles").select("id,full_name").in("id", squareConnectedIds).eq("role", "provider"),
        db.from("provider_services").select("id,provider_id,display_name,service_id").in("provider_id", squareConnectedIds).eq("active", true),
      ]);
      if (profilesError) throw profilesError;
      if (servicesError) throw servicesError;
      const serviceIds = (services ?? []).map(row => row.id);
      const { data: zipRows, error: zipError } = serviceIds.length
        ? await db.from("service_zips").select("provider_service_id,postal_code").in("provider_service_id", serviceIds)
        : { data: [], error: null };
      if (zipError) throw zipError;
      providers = (profiles ?? []).map(profile => {
        const providerServices = (services ?? []).filter(row => row.provider_id === profile.id);
        const providerServiceIds = providerServices.map(row => row.id);
        return {
          id: profile.id,
          name: profile.full_name || "Approved washer",
          services: providerServices.map(row => row.display_name || row.service_id),
          zipCodes: [...new Set((zipRows ?? []).filter(row => providerServiceIds.includes(row.provider_service_id)).map(row => row.postal_code))],
          clearance: (() => { const app = (washerApps ?? []).find(row => row.user_id === profile.id); return app?.screening_status === "clear" && !!app.authorized_at && !app.authorization_revoked_at ? "Standard clearance" : "Provisional pilot approval"; })(),
        };
      }).filter(provider => provider.services.length > 0);
    }

    const paymentByOrder = new Map<string, { status: string; payment_provider: string | null; amount_cents: number }>();
    for (const payment of paymentRows ?? []) {
      if (!paymentByOrder.has(payment.order_id) || payment.status === "succeeded") paymentByOrder.set(payment.order_id, payment);
    }
    const customerById = new Map((customerRows ?? []).map(row => [row.id, row.full_name]));
    const resultOrders = (orders ?? []).map(order => {
      const payment = paymentByOrder.get(order.id);
      const booking = (order.booking_details ?? {}) as Record<string, unknown>;
      const contact = (booking.contact ?? {}) as Record<string, unknown>;
      return {
        ...order,
        pickup_window_start: order.requested_pickup_window_start,
        pickup_window_end: order.requested_pickup_window_end,
        customer_name: customerById.get(order.customer_id) || [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Customer",
        customer_email: String(contact.email ?? ""),
        customer_phone: String(contact.phone ?? ""),
        payment_status: payment?.status ?? null,
        payment_provider: payment?.payment_provider ?? null,
        pickup_zip: pickupZip(order.pickup_address),
      };
    });
    return NextResponse.json({ orders: resultOrders, providers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load dispatch queue." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorize(request);
    if ("response" in auth) return auth.response;
    const appId = process.env.SQUARE_APPLICATION_ID;
    const encryptionKey = process.env.SQUARE_TOKEN_ENCRYPTION_KEY;
    const environment = process.env.SQUARE_ENVIRONMENT === "production" ? "production" : "sandbox";
    const host = new URL(request.url).hostname;
    if (!appId || !encryptionKey) return NextResponse.json({ error: "Square checkout is not configured yet. No checkout link was created." }, { status: 503 });
    if (host === "washmate-2-0-preview-tpt9.onrender.com" && environment !== "sandbox") {
      return NextResponse.json({ error: "The WashMate preview can issue Sandbox checkout links only." }, { status: 503 });
    }
    if (environment === "production" && process.env.SQUARE_LIVE_CHECKOUT_ENABLED !== "true") {
      return NextResponse.json({ error: "Live Square checkout is disabled. No live checkout link was created." }, { status: 503 });
    }
    if (environment === "production" && process.env.SQUARE_TAX_CONFIGURATION_VERIFIED !== "true") {
      return NextResponse.json({ error: "Live Square checkout is blocked until WashMate's tax treatment and checkout tax configuration are verified. No checkout link was created." }, { status: 503 });
    }
    const body = await request.json().catch(() => null);
    const orderId = typeof body?.orderId === "string" ? body.orderId : "";
    const providerId = typeof body?.providerId === "string" ? body.providerId : "";
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (body?.action === "create_checkout_link") {
      if (!uuid.test(orderId)) return NextResponse.json({ error: "Select a valid order." }, { status: 400 });
      const db = createAdminClient();
      const [{ data: order, error: orderError }, { data: payment, error: paymentError }, { data: pickupHold, error: holdError }] = await Promise.all([
        db.from("orders").select("id,order_number,customer_id,provider_id,status").eq("id", orderId).maybeSingle(),
        db.from("payments").select("id,status,provider_id,payment_provider").eq("order_id", orderId).maybeSingle(),
        db.from("pickup_window_holds").select("status,expires_at").eq("order_id", orderId).maybeSingle(),
      ]);
      if (orderError || paymentError || holdError) throw orderError || paymentError || holdError;
      if (!order || order.status !== "pending_payment" || !order.provider_id || !payment || payment.status !== "pending" || payment.provider_id !== order.provider_id || payment.payment_provider !== "square") {
        return NextResponse.json({ error: "This order is not assigned and awaiting Square payment." }, { status: 409 });
      }
      const { data: seller, error: sellerError } = await db.from("square_seller_connections")
        .select("location_id,connection_status").eq("provider_id", order.provider_id).maybeSingle();
      if (sellerError) throw sellerError;
      if (!seller || seller.connection_status !== "active" || !seller.location_id) return NextResponse.json({ error: "The assigned washer's Square connection is not active." }, { status: 409 });
      if (!pickupHold || pickupHold.status !== "held" || new Date(pickupHold.expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: "The pickup reservation has expired. The customer must submit a new request with a fresh pickup window." }, { status: 409 });
      }
      await db.from("square_checkout_sessions").update({ expires_at: new Date().toISOString() })
        .eq("order_id", orderId).is("used_at", null);
      const holdExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      const { error: holdExtendError } = await db.from("pickup_window_holds")
        .update({ expires_at: holdExpiry, updated_at: new Date().toISOString() })
        .eq("order_id", orderId).eq("status", "held");
      if (holdExtendError) throw holdExtendError;
      const checkoutToken = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      const { error: tokenError } = await db.from("square_checkout_sessions").insert({
        token_hash: tokenHash, order_id: orderId, customer_id: order.customer_id, expires_at: expiresAt,
      });
      if (tokenError) throw tokenError;
      const checkoutUrl = new URL("/checkout/square", process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin);
      checkoutUrl.searchParams.set("token", checkoutToken);
      return NextResponse.json({ ok: true, orderNumber: order.order_number, checkoutUrl: checkoutUrl.toString(), checkoutExpiresInMinutes: 30 });
    }
    if (!uuid.test(orderId) || !uuid.test(providerId)) return NextResponse.json({ error: "Select a valid order and washer." }, { status: 400 });

    const db = createAdminClient();
    const [{ data: order, error: orderError }, { data: payment, error: paymentError },
      { data: application, error: applicationError }, { data: provider, error: providerError },
      { data: washerApplication, error: washerApplicationError }, { data: seller, error: sellerError },
      { data: pickupHold, error: holdError }] = await Promise.all([
      db.from("orders").select("id,order_number,customer_id,status,provider_id,pickup_address,minimum_washer_capacity_lbs,requires_bedding_support,requires_comforter_support,booking_details").eq("id", orderId).maybeSingle(),
      db.from("payments").select("id,status,provider_id,payment_provider").eq("order_id", orderId).maybeSingle(),
      db.from("provider_applications").select("id").eq("user_id", providerId).eq("status", "approved").limit(1).maybeSingle(),
      db.from("profiles").select("id").eq("id", providerId).eq("role", "provider").maybeSingle(),
      db.from("washer_applications").select("application_status,screening_status,authorized_at,authorization_revoked_at,provisional_clearance_until,provisional_clearance_approved_by,provisional_identity_reviewed_at,provisional_identity_reviewed_by,training_completed_at,quiz_passed_at,quiz_score,driver_license_object_path,machine_photo_object_path,uses_partner_laundromat,partner_laundromat_id").eq("user_id", providerId).maybeSingle(),
      db.from("square_seller_connections").select("location_id,connection_status").eq("provider_id", providerId).maybeSingle(),
      db.from("pickup_window_holds").select("status,expires_at").eq("order_id", orderId).maybeSingle(),
    ]);
    if (orderError || paymentError || applicationError || providerError || washerApplicationError || sellerError || holdError) throw orderError || paymentError || applicationError || providerError || washerApplicationError || sellerError || holdError;
    if (!order || order.status !== "pending_payment" || order.provider_id) {
      return NextResponse.json({ error: "This order is no longer awaiting washer assignment." }, { status: 409 });
    }
    if ((order.booking_details as Record<string, unknown> | null)?.fulfillment_mode !== "admin_assigned") {
      return NextResponse.json({ error: "This order is not part of the administrator-assignment checkout flow." }, { status: 409 });
    }
    if (!payment || payment.status !== "pending" || payment.provider_id || payment.payment_provider !== "square") {
      return NextResponse.json({ error: "The unpaid Square payment record could not be verified." }, { status: 409 });
    }
    if (!application || !provider) return NextResponse.json({ error: "The selected washer is not an approved provider." }, { status: 400 });
    const standardClearance = washerApplication?.screening_status === "clear"
      && !!washerApplication.authorized_at && !washerApplication.authorization_revoked_at;
    const provisionalClearance = !!washerApplication?.provisional_clearance_until
      && new Date(washerApplication.provisional_clearance_until).getTime() > Date.now()
      && !!washerApplication.provisional_clearance_approved_by
      && !!washerApplication.provisional_identity_reviewed_at
      && !!washerApplication.provisional_identity_reviewed_by;
    const onboardingComplete = washerApplication?.application_status === "approved"
      && !!washerApplication.training_completed_at && !!washerApplication.quiz_passed_at
      && Number(washerApplication.quiz_score ?? 0) >= 80 && !!washerApplication.driver_license_object_path;
    const worksiteReady = washerApplication?.uses_partner_laundromat
      ? !!washerApplication.partner_laundromat_id
      : !!washerApplication?.machine_photo_object_path;
    if (!(standardClearance || provisionalClearance) || !onboardingComplete || !worksiteReady) {
      return NextResponse.json({ error: "This washer has not completed the required onboarding, identity review, and worksite checks. A current provisional approval or completed clear screening is required." }, { status: 409 });
    }
    if (washerApplication?.uses_partner_laundromat && washerApplication.partner_laundromat_id) {
      const { data: partnerAccess, error: partnerAccessError } = await db.from("washer_laundromat_access")
        .select("id").eq("provider_id", providerId).eq("partner_id", washerApplication.partner_laundromat_id).eq("status", "approved").maybeSingle();
      if (partnerAccessError) throw partnerAccessError;
      if (!partnerAccess) return NextResponse.json({ error: "The washer's partner laundromat access must be approved before assignment." }, { status: 409 });
    }
    if (!seller || seller.connection_status !== "active" || !seller.location_id) {
      return NextResponse.json({ error: "The selected washer must connect an active Square account before assignment." }, { status: 409 });
    }
    if (!pickupHold || pickupHold.status !== "held" || new Date(pickupHold.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: "The pickup reservation has expired. Ask the customer to submit a new request with a fresh pickup window." }, { status: 409 });
    }

    const { data: services, error: servicesError } = await db.from("provider_services")
      .select("id").eq("provider_id", providerId).eq("active", true);
    if (servicesError) throw servicesError;
    const serviceIds = (services ?? []).map(row => row.id);
    const zip = pickupZip(order.pickup_address);
    if (!serviceIds.length || !zip) return NextResponse.json({ error: "The order or washer is missing an active service or valid pickup ZIP." }, { status: 409 });
    const { data: coverage, error: coverageError } = await db.from("service_zips")
      .select("id").in("provider_service_id", serviceIds).eq("postal_code", zip).limit(1).maybeSingle();
    if (coverageError) throw coverageError;
    if (!coverage) return NextResponse.json({ error: "This washer does not have service coverage for the pickup ZIP." }, { status: 400 });

    if (order.minimum_washer_capacity_lbs || order.requires_bedding_support || order.requires_comforter_support) {
      const { data: equipment, error: equipmentError } = await db.from("washer_equipment")
        .select("id,capacity_lbs,supports_bedding,supports_comforters").eq("provider_id", providerId).eq("active", true);
      if (equipmentError) throw equipmentError;
      const suitable = (equipment ?? []).some(item =>
        (!order.minimum_washer_capacity_lbs || Number(item.capacity_lbs) >= Number(order.minimum_washer_capacity_lbs)) &&
        (!order.requires_bedding_support || item.supports_bedding) &&
        (!order.requires_comforter_support || item.supports_comforters)
      );
      if (!suitable) return NextResponse.json({ error: "This washer does not have the required active equipment capacity or bulky-item support." }, { status: 400 });
    }

    const assignedAt = new Date().toISOString();
    const { data: updated, error: updateError } = await db.from("orders")
      .update({ provider_id: providerId, provider_assigned_at: assignedAt, updated_at: assignedAt })
      .eq("id", orderId).eq("status", "pending_payment").is("provider_id", null)
      .select("id,order_number").maybeSingle();
    if (updateError) throw updateError;
    if (!updated) return NextResponse.json({ error: "This order was changed by another admin. Refresh and try again." }, { status: 409 });

    const { data: paymentUpdated, error: paymentUpdateError } = await db.from("payments")
      .update({ provider_id: providerId, updated_at: assignedAt })
      .eq("id", payment.id).eq("status", "pending").is("provider_id", null)
      .select("id").maybeSingle();
    if (paymentUpdateError || !paymentUpdated) {
      await db.from("orders").update({ provider_id: null, provider_assigned_at: null, updated_at: new Date().toISOString() }).eq("id", orderId).eq("provider_id", providerId);
      if (paymentUpdateError) throw paymentUpdateError;
      return NextResponse.json({ error: "Payment assignment could not be saved. Please refresh and try again." }, { status: 409 });
    }

    const holdExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const { error: holdExtendError } = await db.from("pickup_window_holds")
      .update({ expires_at: holdExpiry, updated_at: assignedAt })
      .eq("order_id", orderId).eq("status", "held");
    if (holdExtendError) {
      await Promise.all([
        db.from("payments").update({ provider_id: null, updated_at: new Date().toISOString() }).eq("id", payment.id).eq("provider_id", providerId),
        db.from("orders").update({ provider_id: null, provider_assigned_at: null, updated_at: new Date().toISOString() }).eq("id", orderId).eq("provider_id", providerId),
      ]);
      throw holdExtendError;
    }

    const checkoutToken = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
    const { error: tokenError } = await db.from("square_checkout_sessions").insert({
      token_hash: tokenHash,
      order_id: orderId,
      customer_id: order.customer_id,
      expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    });
    if (tokenError) {
      await Promise.all([
        db.from("payments").update({ provider_id: null, updated_at: new Date().toISOString() }).eq("id", payment.id).eq("provider_id", providerId),
        db.from("orders").update({ provider_id: null, provider_assigned_at: null, updated_at: new Date().toISOString() }).eq("id", orderId).eq("provider_id", providerId),
      ]);
      throw tokenError;
    }

    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const checkoutUrl = new URL("/checkout/square", baseUrl);
    checkoutUrl.searchParams.set("token", checkoutToken);

    const { error: eventError } = await db.from("order_events").insert({
      order_id: orderId,
      actor_id: auth.user.id,
      event_type: "admin_provider_assigned",
      from_status: "pending_payment",
      to_status: "pending_payment",
      message: "Administrator assigned an approved, Square-connected washer before customer payment.",
      metadata: { provider_id: providerId, checkout_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString() },
    });
    if (eventError) console.error("WashMate dispatch audit event could not be recorded:", eventError.message);

    return NextResponse.json({
      ok: true,
      orderNumber: updated.order_number,
      checkoutUrl: checkoutUrl.toString(),
      checkoutExpiresInMinutes: 30,
      auditRecorded: !eventError,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Assignment failed." }, { status: 500 });
  }
}
