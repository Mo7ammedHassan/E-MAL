import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import { toMinorUnits } from "../../../utils/money.util";
import Order from "../models/order.model";
import { getOrderDocument } from "./order-shared.service";
import {
  appendOrderStatusHistory,
  applyDerivedOrderStatus,
} from "./recompute-order-status.service";
import { PaymentWebhookInput } from "../validations/payment-webhook.validation";
import {
  applyCommissionSnapshotsToOrder,
  postOnlinePaymentSettlement,
  reverseOnlineOrderPayment,
} from "../../wallet/services/order-settlement.service";

export type PaymentWebhookEvent =
  | "payment.succeeded"
  | "payment.failed"
  | "payment.refunded";

export const handlePaymentWebhook = async (
  payload: PaymentWebhookInput,
): Promise<{ duplicate: boolean }> => {
  let duplicate = false;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      duplicate = false;

      const order = await getOrderDocument(payload.orderId, session);

      if (order.payment.method !== "online") {
        throw new AppError("Order is not configured for online payment", 400);
      }

      if (!Array.isArray(order.payment.processedWebhookEventIds)) {
        order.payment.processedWebhookEventIds = [];
      }

      if (order.payment.processedWebhookEventIds.includes(payload.eventId)) {
        duplicate = true;
        return;
      }

      if (
        toMinorUnits(payload.amount) !== toMinorUnits(order.totals.grandTotal)
      ) {
        throw new AppError("Webhook amount mismatch", 400);
      }

      if (payload.event === "payment.succeeded") {
        if (
          order.orderStatus === "cancelled" ||
          ["paid", "refund_pending", "refunded"].includes(
            order.payment.status,
          ) ||
          order.orderStatus !== "waiting_payment"
        ) {
          throw new AppError(
            "Order is not eligible to receive payment confirmation",
            409,
          );
        }

        const prepared = await applyCommissionSnapshotsToOrder(order, session);

        order.payment.status = "paid";
        order.payment.paidAt = new Date();
        order.payment.processedWebhookEventIds.push(payload.eventId);
        applyDerivedOrderStatus(
          order,
          undefined,
          `Payment succeeded (${payload.eventId})`,
        );

        // Save order first so optimisticConcurrency blocks concurrent races before wallet writes.
        await order.save({ session });
        await postOnlinePaymentSettlement({
          order,
          paymentId: payload.eventId,
          prepared,
          session,
        });
      } else if (payload.event === "payment.failed") {
        if (
          order.orderStatus !== "waiting_payment" ||
          order.payment.status === "paid" ||
          order.delivery.status !== "none"
        ) {
          throw new AppError(
            "Payment failure event is not valid for the current order state",
            409,
          );
        }

        order.payment.status = "failed";
        order.payment.processedWebhookEventIds.push(payload.eventId);
        applyDerivedOrderStatus(
          order,
          undefined,
          `Payment failed (${payload.eventId})`,
        );
        await order.save({ session });
      } else {
        if (
          order.orderStatus !== "cancelled" ||
          !["paid", "refund_pending"].includes(order.payment.status)
        ) {
          throw new AppError(
            "Refund webhook is only valid for cancelled paid/refund-pending orders",
            409,
          );
        }

        order.payment.status = "refunded";
        order.payment.processedWebhookEventIds.push(payload.eventId);
        appendOrderStatusHistory(
          order,
          order.orderStatus,
          undefined,
          `Payment refunded (${payload.eventId})`,
        );

        // Save order first so optimisticConcurrency prevents duplicate reversals.
        await order.save({ session });
        await reverseOnlineOrderPayment({
          order,
          paymentId: payload.eventId,
          session,
        });
      }
    });
  } catch (err: any) {
    // Handle concurrent duplicate webhook deliveries idempotently as 200 instead of 409.
    if (err?.name === "VersionError") {
      const fresh = await Order.findById(payload.orderId)
        .select("payment.processedWebhookEventIds")
        .lean();
      if (fresh?.payment?.processedWebhookEventIds?.includes(payload.eventId)) {
        return { duplicate: true };
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }

  return { duplicate };
};
