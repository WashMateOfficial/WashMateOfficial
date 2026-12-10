import type { Express, Request, Response } from "express";
import express from "express";
import { getSandboxStripeClient } from "../stripeClient";
import { storage } from "../storage";
import { logger } from "../lib/logger";
import { notifyClearedWashersOfNewOrder } from "../push";

export function mountStripeCheckoutTestWebhook(app: Express) {
  app.post("/api/stripe/test-checkout-webhook", express.raw({ type: "application/json" }), async (req: Request, res: Response) => {
    const secret = process.env["STRIPE_TEST_WEBHOOK_SECRET"];
    if (!secret) return res.status(503).json({ message: "Test webhook not configured" });
    const signature = req.headers["stripe-signature"];
    if (typeof signature !== "string") return res.status(400).json({ message: "Missing stripe-signature" });
    let event;
    try {
      const stripe = await getSandboxStripeClient();
      event = stripe.webhooks.constructEvent(req.body as Buffer, signature, secret);
    } catch (err) {
      logger.warn({ err }, "Stripe test Checkout webhook signature verification failed");
      return res.status(400).json({ message: "Invalid signature" });
    }
    try {
      const supported = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"];
      if (!supported.includes(event.type)) return res.status(200).json({ received: true });
      const session = event.data.object as {
        id: string; mode?: string | null; payment_status?: string | null; currency?: string | null;
        amount_total?: number | null; client_reference_id?: string | null;
        metadata?: Record<string, string> | null; payment_intent?: string | { id: string } | null;
      };
      const orderId = Number(session.metadata?.["washmateOrderId"]);
      const customerId = session.metadata?.["washmateCustomerId"];
      if (!Number.isSafeInteger(orderId) || orderId <= 0 || !customerId || session.mode !== "payment" || session.client_reference_id !== String(orderId)) {
        logger.warn({ checkoutSessionId: session.id }, "Ignored Checkout event with invalid order metadata");
        return res.status(200).json({ received: true });
      }
      const order = await storage.getOrder(orderId);
      if (!order || order.customerId !== customerId || order.stripeCheckoutSessionId !== session.id) {
        logger.warn({ orderId, checkoutSessionId: session.id }, "Ignored Checkout event that does not match stored order");
        return res.status(200).json({ received: true });
      }
      if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
        await storage.markOrderPaymentFailed(orderId, session.id);
        return res.status(200).json({ received: true });
      }
      if (session.payment_status !== "paid" || session.currency !== "usd" || session.amount_total !== order.totalFee * 100) {
        logger.warn({ orderId, checkoutSessionId: session.id }, "Checkout payment mismatch; order remains unavailable");
        return res.status(200).json({ received: true });
      }
      const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
      const paidOrder = await storage.markOrderPaymentPaid(orderId, session.id, paymentIntentId);
      if (paidOrder) {
        void notifyClearedWashersOfNewOrder(paidOrder.id);
        logger.info({ orderId: paidOrder.id }, "Order payment confirmed and released to cleared washers");
      }
      return res.status(200).json({ received: true });
    } catch (err) {
      logger.error({ err, eventType: event.type }, "Failed to process Stripe test Checkout webhook");
      return res.status(500).json({ message: "Internal error processing test Checkout webhook" });
    }
  });
}
