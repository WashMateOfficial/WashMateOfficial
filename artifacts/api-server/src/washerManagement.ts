import type { Express, Request, Response } from "express";
import { z } from "zod/v3";
import { pool } from "./db";
import { isAuthenticated, getUserId } from "./auth";
import { isIncidentAdmin } from "./incidentPolicy";

function admin(req: Request) {
  if (!isIncidentAdmin(getUserId(req))) {
    const error = new Error("Administrator access required") as Error & { status?: number };
    error.status = 403;
    throw error;
  }
}
function wrap(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    try { await fn(req, res); }
    catch (error: any) {
      const status = Number(error?.status) || (error?.name === "ZodError" ? 400 : 503);
      res.status(status).json({ message: status === 503 ? "Washer management service is temporarily unavailable." : error.message });
    }
  };
}
function orderId(req: Request) {
  const parsed = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!parsed.success) throw Object.assign(new Error("Invalid order ID"), { status: 400 });
  return parsed.data;
}
async function authorizedOrder(id: number, uid: string) {
  const result = await pool.query(
    "SELECT id, customer_id, washer_id, status FROM orders WHERE id=$1",
    [id],
  );
  const order = result.rows[0];
  if (!order || (order.customer_id !== uid && order.washer_id !== uid && !isIncidentAdmin(uid))) {
    throw Object.assign(new Error("Order not found"), { status: 404 });
  }
  return order as { id: number; customer_id: string; washer_id: string | null; status: string };
}

export function registerWasherManagementRoutes(app: Express) {
  // The directory and profile APIs deliberately return only operational fields.
  // Tax IDs, dates of birth, bank account/routing numbers, and screening report IDs
  // are never selected or serialized here.
  app.get("/api/admin/washers", isAuthenticated, wrap(async (req, res) => {
    admin(req);
    const result = await pool.query(`
      SELECT u.id AS "washerId", u.email, u.first_name AS "firstName",
        u.last_name AS "lastName", u.created_at AS "joinedAt",
        wp.bg_check_status AS "backgroundStatus",
        COALESCE(wac.status, 'active') AS status,
        wac.reason AS "statusReason",
        (SELECT COUNT(*)::int FROM orders o WHERE o.washer_id=u.id) AS "orderCount",
        (SELECT COUNT(*)::int FROM orders o WHERE o.washer_id=u.id AND o.status='completed') AS "completedOrders",
        (SELECT COALESCE(SUM(o.total_fee),0)::numeric FROM orders o WHERE o.washer_id=u.id AND o.status='completed') AS "completedOrderValue",
        (SELECT COALESCE(SUM(p.amount_cents),0)::int FROM payouts p WHERE p.washer_id=u.id AND p.status='paid') AS "paidEarningsCents",
        (SELECT COUNT(*)::int FROM incidents i WHERE i.washer_id=u.id) AS "incidentCount"
      FROM users u
      LEFT JOIN washer_profiles wp ON wp.user_id=u.id
      LEFT JOIN washer_admin_controls wac ON wac.washer_id=u.id
      WHERE u.role='washer'
      ORDER BY u.created_at DESC
    `);
    res.json({ washers: result.rows });
  }));

  app.get("/api/admin/washers/:id", isAuthenticated, wrap(async (req, res) => {
    admin(req);
    const washerId = z.string().min(1).max(255).parse(req.params.id);
    const user = await pool.query(`
      SELECT u.id AS "washerId", u.email, u.first_name AS "firstName",
        u.last_name AS "lastName", u.created_at AS "joinedAt",
        wp.phone, wp.business_name AS "businessName", wp.bg_check_status AS "backgroundStatus",
        wp.verified_bank_name AS "verifiedBankName",
        wp.verified_account_last4 AS "verifiedAccountLast4",
        COALESCE(wac.status,'active') AS status, wac.reason AS "statusReason",
        wac.updated_at AS "statusUpdatedAt"
      FROM users u LEFT JOIN washer_profiles wp ON wp.user_id=u.id
      LEFT JOIN washer_admin_controls wac ON wac.washer_id=u.id
      WHERE u.id=$1 AND u.role='washer'
    `, [washerId]);
    if (!user.rowCount) { res.status(404).json({ message: "Washer not found" }); return; }
    const [orders, incidents, payouts] = await Promise.all([
      pool.query(`SELECT id, status, payment_status AS "paymentStatus", load_size AS "loadSize",
        total_fee AS "totalFee", created_at AS "createdAt", payout_id AS "payoutId"
        FROM orders WHERE washer_id=$1 ORDER BY created_at DESC LIMIT 200`, [washerId]),
      pool.query(`SELECT id, order_id AS "orderId", category, status, created_at AS "createdAt"
        FROM incidents WHERE washer_id=$1 ORDER BY created_at DESC LIMIT 100`, [washerId]),
      pool.query(`SELECT id, amount_cents AS "amountCents", status, order_count AS "orderCount",
        created_at AS "createdAt", paid_at AS "paidAt"
        FROM payouts WHERE washer_id=$1 ORDER BY created_at DESC LIMIT 100`, [washerId]),
    ]);
    res.json({ washer: user.rows[0], orders: orders.rows, incidents: incidents.rows, payouts: payouts.rows });
  }));

  app.post("/api/admin/washers/:id/status", isAuthenticated, wrap(async (req, res) => {
    admin(req);
    const washerId = z.string().min(1).max(255).parse(req.params.id);
    const input = z.object({
      status: z.enum(["active", "suspended"]),
      reason: z.string().trim().max(1000).optional().default(""),
    }).strict().parse(req.body);
    if (input.status === "suspended" && input.reason.length < 5) {
      res.status(400).json({ message: "Add a reason of at least 5 characters before suspending a washer." }); return;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize suspension/reactivation with claimOrder's user-row lock.
      const user = await client.query("SELECT id FROM users WHERE id=$1 AND role='washer' FOR UPDATE", [washerId]);
      if (!user.rowCount) {
        await client.query("ROLLBACK");
        res.status(404).json({ message: "Washer not found" });
        return;
      }
      const result = await client.query(`
        INSERT INTO washer_admin_controls (washer_id,status,reason,updated_by,updated_at)
        VALUES ($1,$2,$3,$4,NOW())
        ON CONFLICT (washer_id) DO UPDATE SET status=EXCLUDED.status, reason=EXCLUDED.reason,
          updated_by=EXCLUDED.updated_by, updated_at=NOW()
        RETURNING washer_id AS "washerId", status, reason, updated_at AS "updatedAt"
      `, [washerId, input.status, input.status === "suspended" ? input.reason : null, getUserId(req)]);
      await client.query("COMMIT");
      res.json(result.rows[0]);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }));

  app.get("/api/washer/history", isAuthenticated, wrap(async (req, res) => {
    const uid = getUserId(req);
    const result = await pool.query(`
      SELECT o.id, o.status, o.load_size AS "loadSize", o.total_fee AS "totalFee",
        o.created_at AS "createdAt", o.payout_id AS "payoutId",
        COALESCE((SELECT json_agg(json_build_object('id',f.id,'kind',f.kind,'rating',f.rating,
          'message',f.message,'status',f.status,'createdAt',f.created_at)
          ORDER BY f.created_at DESC) FROM order_feedback f WHERE f.order_id=o.id AND f.kind <> 'progress_note'), '[]'::json) AS feedback
      FROM orders o WHERE o.washer_id=$1 ORDER BY o.created_at DESC LIMIT 250
    `, [uid]);
    res.json({ orders: result.rows });
  }));

  app.get("/api/orders/:id/feedback", isAuthenticated, wrap(async (req, res) => {
    const uid = getUserId(req);
    const order = await authorizedOrder(orderId(req), uid);
    const adminUser = isIncidentAdmin(uid);
    const result = await pool.query(`
      SELECT f.id, f.order_id AS "orderId", f.author_id AS "authorId",
        f.author_role AS "authorRole", f.kind, f.rating, f.message, f.status,
        f.admin_note AS "adminNote", f.resolved_at AS "resolvedAt", f.created_at AS "createdAt"
      FROM order_feedback f WHERE f.order_id=$1 ORDER BY f.created_at ASC
    `, [order.id]);
    res.json({ feedback: result.rows.map((row: any) => {
      if (!adminUser) { const { adminNote: _privateNote, ...visible } = row; return visible; }
      return row;
    }) });
  }));

  app.post("/api/orders/:id/feedback", isAuthenticated, wrap(async (req, res) => {
    const uid = getUserId(req);
    const id = orderId(req);
    const order = await authorizedOrder(id, uid);
    const authorRole = order.customer_id === uid ? "customer" : order.washer_id === uid ? "washer" : null;
    if (!authorRole) { res.status(403).json({ message: "Only the customer or assigned washer may post to this order." }); return; }
    const input = z.object({
      kind: z.enum(["progress_note", "feedback", "complaint"]),
      message: z.string().trim().min(1).max(4000),
      rating: z.number().int().min(1).max(5).nullable().optional(),
    }).strict().parse(req.body);
    if (input.kind === "progress_note" && (authorRole !== "washer" || order.status === "completed")) {
      res.status(409).json({ message: "Washer progress notes are available only while the order is active." }); return;
    }
    if ((input.kind === "feedback" || input.kind === "complaint") && order.status !== "completed") {
      res.status(409).json({ message: "Post-service feedback and complaints are available after the order is completed." }); return;
    }
    if (input.rating != null && (input.kind !== "feedback" || authorRole !== "customer")) {
      res.status(400).json({ message: "Only customer post-service feedback can include a star rating." }); return;
    }
    if (input.kind === "feedback" && authorRole === "customer" && input.rating == null) {
      res.status(400).json({ message: "Choose a 1–5 star rating with your customer feedback." }); return;
    }
    const inserted = await pool.query(`
      INSERT INTO order_feedback (order_id,author_id,author_role,kind,rating,message)
      VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id, order_id AS "orderId", author_id AS "authorId",
        author_role AS "authorRole", kind, rating, message, status, created_at AS "createdAt"
    `, [id, uid, authorRole, input.kind, input.rating ?? null, input.message]);
    res.status(201).json(inserted.rows[0]);
  }));

  app.get("/api/admin/feedback", isAuthenticated, wrap(async (req, res) => {
    admin(req);
    const status = z.enum(["open", "resolved", "all"]).catch("open").parse(req.query.status);
    const result = await pool.query(`
      SELECT f.id, f.order_id AS "orderId", f.author_id AS "authorId",
        f.author_role AS "authorRole", f.kind, f.rating, f.message, f.status,
        f.admin_note AS "adminNote", f.created_at AS "createdAt",
        u.email AS "authorEmail", o.washer_id AS "washerId", o.customer_id AS "customerId"
      FROM order_feedback f JOIN users u ON u.id=f.author_id JOIN orders o ON o.id=f.order_id
      WHERE ($1='all' OR f.status=$1) ORDER BY f.created_at DESC LIMIT 500
    `, [status]);
    res.json({ feedback: result.rows });
  }));

  app.post("/api/admin/feedback/:id/resolve", isAuthenticated, wrap(async (req, res) => {
    admin(req);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const input = z.object({ note: z.string().trim().min(1).max(2000) }).strict().parse(req.body);
    const result = await pool.query(`
      UPDATE order_feedback SET status='resolved', admin_note=$2, resolved_by=$3, resolved_at=NOW()
      WHERE id=$1 RETURNING id, order_id AS "orderId", status, admin_note AS "adminNote", resolved_at AS "resolvedAt"
    `, [id, input.note, getUserId(req)]);
    if (!result.rowCount) { res.status(404).json({ message: "Feedback item not found" }); return; }
    res.json(result.rows[0]);
  }));
}
