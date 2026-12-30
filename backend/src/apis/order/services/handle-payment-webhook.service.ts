import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import { toMinorUnits } from "../../../utils/money.util";
import Order from "../models/order.model";
import Payment from "../models/payment.model";
import PaymentSplit from "../../wallet/models/payment-split.model";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";
import jobQueue from "../../../services/job-queue.service";
import logger from "../../../utils/logger";
import {
  NotificationEntityType,
  NotificationEvent,
} from "../../notifications/constants/notification.constants";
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
import {
  ensureSystemWallets,
  postDoubleEntryTransfer,
} from "../../wallet/services/ledger.service";

export type PaymentWebhookEvent =
  | "payment.succeeded"
  | "payment.failed"
  | "payment.refunded";

export const handlePaymentWebhook = async (
  payload: PaymentWebhookInput,
): Promise<{ duplicate: boolean }> => {
  let duplicate = false;
  let shouldNotifyPaymentEvent = false;
  let resolvedOrderId: string | undefined = payload.orderId;
  let orderUserId: string | undefined;
  let affectedStoreIds: string[] = [];

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      duplicate = false;
      shouldNotifyPaymentEvent = false;
      resolvedOrderId = payload.orderId;
      orderUserId = undefined;
      affectedStoreIds = [];

      let paymentDoc = payload.providerOrderId
        ? await Payment.findOne({
            providerOrderId: payload.providerOrderId,
          } as any).session(session)
        : null;

      if (!resolvedOrderId) {
        if (!paymentDoc) {
          throw new AppError("Payment record not found", 404);
        }
        resolvedOrderId = String(paymentDoc.orderId);
      }

      const order = await getOrderDocument(resolvedOrderId, session);
      if (paymentDoc && String(paymentDoc.orderId) !== String(order._id)) {
        throw new AppError(
          "Webhook orderId does not match payment record",
          400,
        );
      }
      orderUserId = String(order.userId);
      affectedStoreIds = order.stores.map((s) => String(s.storeId));

      if (order.payment.method !== "online") {
        throw new AppError("Order is not configured for online payment", 400);
      }

      if (!paymentDoc && !payload.providerOrderId && order.payment.paymentRecordId) {
        paymentDoc = await Payment.findById(
          order.payment.paymentRecordId,
        ).session(session);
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

      if (
        paymentDoc &&
        paymentDoc.amountMinor !== toMinorUnits(payload.amount)
      ) {
        throw new AppError("Webhook amount does not match payment record", 400);
      }

      const now = new Date();
      const amountMinor = toMinorUnits(order.totals.grandTotal);

      const ensurePaymentDoc = async () => {
        if (paymentDoc) return paymentDoc;
        const [created] = await Payment.create(
          [
            {
              orderId: order._id,
              userId: order.userId,
              method: "kashier",
              provider: payload.providerOrderId ? "kashier" : "sandbox",
              providerOrderId:
                payload.providerOrderId || `ORD-${String(order._id)}-WH`,
              amountMinor,
              currency: "EGP",
              status: "pending",
              webhookEventIds: [],
              phoneNumber: order.buyerSnapshot.phone,
            },
          ],
          { session },
        );
        paymentDoc = created;
        return created;
      };

      if (payload.event === "payment.succeeded") {
        const isAlreadySettledStatus = [
          "paid",
          "refund_pending",
          "refunded",
        ].includes(order.payment.status);
        const isCancelledOrder = order.orderStatus === "cancelled";

        if (isCancelledOrder || isAlreadySettledStatus) {
          // Recover late/duplicate captures without reactivating cancelled orders or dropping funds.
          const activePayment = await ensurePaymentDoc();
          const hasExistingOrderSplits = Boolean(
            await PaymentSplit.exists({
              orderId: order._id,
              paymentId: String(activePayment._id),
            } as any).session(session),
          );
          const alreadyHandledPayment =
            activePayment.status === "refunded" ||
            activePayment.status === "refund_pending" ||
            hasExistingOrderSplits ||
            (!isCancelledOrder &&
              order.payment.paymentRecordId &&
              String(order.payment.paymentRecordId) === String(activePayment._id) &&
              activePayment.status === "paid");

          if (alreadyHandledPayment) {
            if (!order.payment.processedWebhookEventIds.includes(payload.eventId)) {
              order.payment.processedWebhookEventIds.push(payload.eventId);
              await order.save({ session });
            }
            if (!activePayment.webhookEventIds.includes(payload.eventId)) {
              activePayment.webhookEventIds.push(payload.eventId);
              await activePayment.save({ session });
            }
            duplicate = true;
            return;
          }

          activePayment.status = "refund_pending";
          activePayment.paidAt = activePayment.paidAt ?? now;
          if (payload.transactionId) {
            activePayment.transactionId = payload.transactionId;
          }
          if (!activePayment.webhookEventIds.includes(payload.eventId)) {
            activePayment.webhookEventIds.push(payload.eventId);
          }

          order.payment.processedWebhookEventIds.push(payload.eventId);
          const orderHasPrimarySettled = ["paid", "refund_pending", "refunded"].includes(
            order.payment.status,
          );
          if (isCancelledOrder && !orderHasPrimarySettled) {
            order.payment.status = "refund_pending";
            if (!order.payment.paymentRecordId) {
              order.payment.paymentRecordId = activePayment._id;
            }
            appendOrderStatusHistory(
              order,
              order.orderStatus,
              undefined,
              `Late payment captured after cancellation; flagged for refund (${payload.eventId})`,
            );
          } else {
            appendOrderStatusHistory(
              order,
              order.orderStatus,
              undefined,
              `Duplicate/late payment (${String(activePayment._id)}) captured; flagged for separate refund (${payload.eventId})`,
            );
          }

          // Save order first for optimisticConcurrency safety before wallet writes.
          await order.save({ session });
          await activePayment.save({ session });

          const systemWallets = await ensureSystemWallets(session);
          await postDoubleEntryTransfer(
            {
              idempotencyKey: `late_capture:${String(activePayment._id)}:hold`,
              type: "payment_hold",
              debitWalletId: systemWallets.externalClearing._id,
              debitBucket: "available",
              creditWalletId: systemWallets.escrow._id,
              creditBucket: "available",
              amount: amountMinor,
              orderId: order._id,
              paymentId: String(activePayment._id),
              note: `Captured funds held in escrow pending refund (${payload.eventId})`,
            },
            session,
          );
          return;
        }

        if (order.orderStatus !== "waiting_payment") {
          throw new AppError(
            "Order is not eligible to receive payment confirmation",
            409,
          );
        }

        const activePayment = await ensurePaymentDoc();
        const prepared = await applyCommissionSnapshotsToOrder(order, session);

        order.payment.status = "paid";
        order.payment.paidAt = now;
        order.payment.paymentRecordId = activePayment._id;
        order.payment.processedWebhookEventIds.push(payload.eventId);
        applyDerivedOrderStatus(
          order,
          undefined,
          `Payment succeeded (${payload.eventId})`,
        );

        // Save order first so optimisticConcurrency blocks concurrent races before wallet writes.
        await order.save({ session });

        activePayment.status = "paid";
        activePayment.paidAt = now;
        if (payload.transactionId) {
          activePayment.transactionId = payload.transactionId;
        }
        if (!activePayment.webhookEventIds.includes(payload.eventId)) {
          activePayment.webhookEventIds.push(payload.eventId);
        }
        await activePayment.save({ session });

        await postOnlinePaymentSettlement({
          order,
          paymentId: String(activePayment._id),
          prepared,
          session,
        });
        shouldNotifyPaymentEvent = true;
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

        const activePayment = await ensurePaymentDoc();

        // Always mark this specific payment attempt as failed, but never clobber
        // a newer active retry session on the Order itself.
        const isCurrentOrderAttempt =
          !order.payment.paymentRecordId ||
          String(order.payment.paymentRecordId) === String(activePayment._id);

        if (isCurrentOrderAttempt) {
          order.payment.status = "failed";
          order.payment.paymentRecordId = activePayment._id;
          order.payment.processedWebhookEventIds.push(payload.eventId);
          applyDerivedOrderStatus(
            order,
            undefined,
            `Payment failed (${payload.eventId})`,
          );
          await order.save({ session });
          shouldNotifyPaymentEvent = true;
        } else {
          order.payment.processedWebhookEventIds.push(payload.eventId);
          await order.save({ session });
        }

        activePayment.status = "failed";
        activePayment.failedAt = now;
        if (payload.transactionId) {
          activePayment.transactionId = payload.transactionId;
        }
        if (!activePayment.webhookEventIds.includes(payload.eventId)) {
          activePayment.webhookEventIds.push(payload.eventId);
        }
        await activePayment.save({ session });
      } else {
        const isPrimaryPayment =
          !paymentDoc ||
          !order.payment.paymentRecordId ||
          String(paymentDoc._id) === String(order.payment.paymentRecordId);

        // If this webhook targets a separate late/duplicate payment doc, refund only that doc
        // without clobbering the order's primary payment record or status.
        if (!isPrimaryPayment && paymentDoc) {
          if (paymentDoc.status === "refunded") {
            order.payment.processedWebhookEventIds.push(payload.eventId);
            await order.save({ session });
            if (!paymentDoc.webhookEventIds.includes(payload.eventId)) {
              paymentDoc.webhookEventIds.push(payload.eventId);
              if (payload.transactionId && !paymentDoc.refundTransactionId) {
                paymentDoc.refundTransactionId = payload.transactionId;
              }
              await paymentDoc.save({ session });
            }
            duplicate = true;
            return;
          }
          if (paymentDoc.status !== "refund_pending") {
            throw new AppError(
              "Secondary payment refund webhook requires refund_pending status",
              409,
            );
          }

          order.payment.processedWebhookEventIds.push(payload.eventId);
          appendOrderStatusHistory(
            order,
            order.orderStatus,
            undefined,
            `Secondary late/duplicate payment (${String(paymentDoc._id)}) refunded (${payload.eventId})`,
          );
          await order.save({ session });

          paymentDoc.status = "refunded";
          paymentDoc.refundedAt = now;
          if (payload.transactionId) {
            paymentDoc.refundTransactionId = payload.transactionId;
          }
          if (!paymentDoc.webhookEventIds.includes(payload.eventId)) {
            paymentDoc.webhookEventIds.push(payload.eventId);
          }
          await paymentDoc.save({ session });

          await reverseOnlineOrderPayment({
            order,
            paymentId: String(paymentDoc._id),
            session,
          });
          return;
        }

        // Handle late refund webhooks for already-refunded orders idempotently (200 OK).
        if (
          order.orderStatus === "cancelled" &&
          order.payment.status === "refunded"
        ) {
          order.payment.processedWebhookEventIds.push(payload.eventId);
          await order.save({ session });
          if (
            paymentDoc &&
            !paymentDoc.webhookEventIds.includes(payload.eventId)
          ) {
            paymentDoc.webhookEventIds.push(payload.eventId);
            if (payload.transactionId && !paymentDoc.refundTransactionId) {
              paymentDoc.refundTransactionId = payload.transactionId;
            }
            await paymentDoc.save({ session });
          }
          duplicate = true;
          return;
        }

        if (
          order.orderStatus !== "cancelled" ||
          !["paid", "refund_pending"].includes(order.payment.status)
        ) {
          throw new AppError(
            "Refund webhook is only valid for cancelled paid/refund-pending orders",
            409,
          );
        }

        const activePayment = await ensurePaymentDoc();

        order.payment.status = "refunded";
        if (!order.payment.paymentRecordId) {
          order.payment.paymentRecordId = activePayment._id;
        }
        order.payment.processedWebhookEventIds.push(payload.eventId);
        appendOrderStatusHistory(
          order,
          order.orderStatus,
          undefined,
          `Payment refunded (${payload.eventId})`,
        );

        // Save order first so optimisticConcurrency prevents duplicate reversals.
        await order.save({ session });

        activePayment.status = "refunded";
        activePayment.refundedAt = now;
        if (payload.transactionId) {
          activePayment.refundTransactionId = payload.transactionId;
        }
        if (!activePayment.webhookEventIds.includes(payload.eventId)) {
          activePayment.webhookEventIds.push(payload.eventId);
        }
        await activePayment.save({ session });

        await reverseOnlineOrderPayment({
          order,
          paymentId: String(activePayment._id),
          session,
        });
      }
    });
  } catch (err: any) {
    // Handle concurrent duplicate webhook deliveries idempotently as 200 instead of 409.
    if (err?.name === "VersionError" && resolvedOrderId) {
      const fresh = await Order.findById(resolvedOrderId)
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

  if (!duplicate && affectedStoreIds.length > 0) {
    await Promise.all(
      affectedStoreIds.map((sid) => invalidateStoreDashboardCache(sid)),
    );
  }

  if (
    !duplicate &&
    shouldNotifyPaymentEvent &&
    orderUserId &&
    resolvedOrderId &&
    (payload.event === "payment.succeeded" || payload.event === "payment.failed")
  ) {
    const isSuccess = payload.event === "payment.succeeded";
    await jobQueue
      .enqueue("notification.create", {
        recipientId: orderUserId,
        title: isSuccess ? "Payment Confirmed" : "Payment Failed",
        message: isSuccess
          ? `Payment for your order ${resolvedOrderId} was confirmed successfully.`
          : `Payment for your order ${resolvedOrderId} failed. Please retry payment to complete your order.`,
        type: isSuccess
          ? NotificationEvent.payment_success
          : NotificationEvent.payment_failed,
        entityType: NotificationEntityType.order,
        entityId: resolvedOrderId,
      })
      .catch((err: any) => {
        logger.error(
          { err: err?.message || String(err), orderId: resolvedOrderId },
          "[PaymentWebhook] Failed enqueueing payment notification",
        );
      });
  }

  return { duplicate };
};
