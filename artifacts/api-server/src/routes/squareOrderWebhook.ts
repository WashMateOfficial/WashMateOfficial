import type { Express, Request, Response } from "express";
import express from "express";
import crypto from "node:crypto";
import { storage } from "../storage";
import { logger } from "../lib/logger";
import { retrieveSquareOrder, retrieveSquarePayment } from "../squareClient";
import { notifyClearedWashersOfNewOrder } from "../push";

function hasValidSquareSignature(rawBody: Buffer, signature: string | undefined): boolean {
  const key = process.env["SQUARE_WEBHOOK_SIGNATURE_KEY"];
  const notificationUrl = process.env["SQUARE_WEBHOOK_URL"];
  if (!key || !notificationUrl || !signature) return false;
  const expected = crypto
    .createHmac("sha256", key)
    .update(notificationUrl + rawBody.toString("utf8"), "utf8")
    .digest();
  let received: Buffer;
  try {
    received = Buffer.from(signature, "base64");
  } catch {
    return false;
  }
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

export function mountSquareOrderWebhook(app: Express) {
  app.post(
    "/api/square/webhook",
    express.raw({ type: "application/json" }),
    async (req: Request, res: Response) => {
      const rawBody = req.body as Buffer;
      const signature = req.headers["x-square-hmacsha256-signature"];
      if (!process.env["SQUARE_WEBHOOK_SIGNATURE_KEY"] || !process.env["SQUARE_WEBHOOK_URL"]) {
        logger.warn("Square webhook received before signature settings were configured");
        return res.status(503).json({ message: "Square webhook not configured" });
      }
      if (!Buffer.isBuffer(rawBody) || !hasValidSquareSignature(rawBody, typeof signature === "string" ? signature : undefined)) {
        logger.warn("Square webhook signature verification failed");
        return res.status(400).json({ message: "Invalid Square signature" });
      }

      let event: any;
      try {
        event = JSON.parse(rawBody.toString("utf8"));
      } catch {
        return res.status(400).json({ message: "Invalid JSON body" });
      }
      if (event?.type !== "payment.updated") {
        return res.status(200).json({ received: true });
      }

      try {
        const eventPaymentId = event.data?.object?.payment?.id ?? event.data?.object?.id;
        if (typeof eventPaymentId !== "string" || !eventPaymentId) {
          return res.status(200).json({ received: true });
        }

        // Never trust the webhook's payment fields alone. Fetch the payment and
        // associated Square order from Square before changing WashMate state.
        const paymentResponse = await retrieveSquarePayment(eventPaymentId);
        const payment = paymentResponse.payment;
        if (!payment?.order_id) return res.status(200).json({ received: true });

        const orderResponse = await retrieveSquareOrder(payment.order_id);
        const squareOrder = orderResponse.order;
        const referenceId = String(squareOrder?.reference_id ?? "");
        const isCustomerUnlock = referenceId.startsWith("customer-unlock:");
        const customerUnlockUserId = isCustomerUnlock ? referenceId.slice("customer-unlock:".length) : "";
        const localOrderId = isCustomerUnlock ? 0 : Number(referenceId);

        const configLocationId = process.env["SQUARE_LOCATION_ID"];
        const expectedCents = Number.isSafeInteger(Number(squareOrder?.total_money?.amount))
          ? Number(squareOrder.total_money.amount)
          : -1;
        if (
          squareOrder?.id !== payment.order_id ||
          squareOrder?.location_id !== configLocationId ||
          payment?.location_id !== configLocationId ||
          payment?.order_id !== squareOrder.id ||
          payment?.amount_money?.currency !== "USD" ||
          expectedCents <= 0 ||
          payment?.amount_money?.amount !== expectedCents ||
          (isCustomerUnlock && expectedCents !== 299) ||
          (!isCustomerUnlock && (!Number.isSafeInteger(localOrderId) || localOrderId <= 0))
        ) {
          logger.warn({ paymentId: eventPaymentId, squareOrderId: payment.order_id }, "Square payment/order verification mismatch");
          return res.status(200).json({ received: true });
        }

        if (payment.status !== "COMPLETED") {
          if (!isCustomerUnlock && (payment.status === "FAILED" || payment.status === "CANCELED")) {
            await storage.markOrderPaymentFailed(localOrderId, squareOrder.id);
          }
          return res.status(200).json({ received: true });
        }

        if (isCustomerUnlock) {
          const user = await storage.getUser(customerUnlockUserId);
          if (
            !user ||
            user.role !== "customer" ||
            user.customerUnlockPaymentIntentId !== squareOrder.id
          ) {
            logger.warn({ squareOrderId: squareOrder.id }, "Square customer unlock does not match the current WashMate checkout");
            return res.status(200).json({ received: true });
          }
          await storage.markUnlocked(customerUnlockUserId, squareOrder.id);
          logger.info({ userId: customerUnlockUserId, squarePaymentId: payment.id }, "Square customer unlock confirmed");
          return res.status(200).json({ received: true });
        }

        const localOrder = await storage.getOrder(localOrderId);
        if (!localOrder || localOrder.totalFee * 100 !== expectedCents) {
          logger.warn({ localOrderId, squareOrderId: squareOrder.id }, "Square payment does not match WashMate order total");
          return res.status(200).json({ received: true });
        }

        const paidOrder = await storage.markOrderPaymentPaid(localOrderId, squareOrder.id, payment.id);
        if (paidOrder) {
          void notifyClearedWashersOfNewOrder(paidOrder.id);
          logger.info({ orderId: paidOrder.id, squarePaymentId: payment.id }, "Square payment confirmed and order released to cleared washers");
        }
        return res.status(200).json({ received: true });
      } catch (err) {
        logger.error({ err, eventId: event?.event_id }, "Failed to process Square payment webhook");
        return res.status(500).json({ message: "Internal error processing Square webhook" });
      }
    },
  );
}
