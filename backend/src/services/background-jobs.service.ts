import mongoose from "mongoose";
import environment from "../config/environment";
import jobQueue from "./job-queue.service";
import logger from "../utils/logger";
import { sendEmail, SentEmailRecord } from "../apis/auth/services/email.service";
import Order from "../apis/order/models/order.model";
import PaymentSplit from "../apis/wallet/models/payment-split.model";
import { notifyOrderEvent } from "../apis/notifications/services/notify-order-event.service";
import { createNotification } from "../apis/notifications/services/create-notification.service";
import { CreateNotificationInput } from "../apis/notifications/types/notification.types";
import {
  ORDER_NOTIFICATION_EVENTS,
  OrderNotificationEventType,
} from "../apis/notifications/constants/order-notification.constants";
import { restoreOrderItemsStock } from "../apis/products-and-variants/services/inventory.service";
import { appendOrderStatusHistory } from "../apis/order/services/recompute-order-status.service";
import { releaseOrderSplitsToAvailable } from "../apis/wallet/services/order-settlement.service";
import { getPlatformWalletOverview } from "../apis/wallet/services/get-wallet.service";
import {
  invalidateProductCache,
  invalidateStoreDashboardCache,
} from "./cache-invalidation.util";

export interface OrderNotifyJobPayload {
  orderId: string;
  eventType: OrderNotificationEventType;
}

const MAX_SWEEP_BATCH = 50;
let handlersRegistered = false;
let schedulerTimers: NodeJS.Timeout[] = [];

export async function expireAbandonedOnlineOrders(
  olderThanMinutes: number = environment.UNPAID_ORDER_TIMEOUT_MINUTES,
): Promise<{ expiredCount: number; orderIds: string[] }> {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
  const timeoutFilter = {
    $or: [
      { waitingPaymentAt: { $lte: cutoff } },
      { waitingPaymentAt: null, createdAt: { $lte: cutoff } },
    ],
  };
  const candidates = await Order.find({
    orderStatus: "waiting_payment",
    "payment.method": "online",
    "payment.status": { $in: ["pending", "failed"] },
    "delivery.status": "none",
    ...timeoutFilter,
  } as any)
    .select("_id")
    .sort({ waitingPaymentAt: 1, createdAt: 1 })
    .limit(MAX_SWEEP_BATCH)
    .lean();

  const expiredIds: string[] = [];

  for (const candidate of candidates) {
    let cancelledOrder: InstanceType<typeof Order> | null = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        cancelledOrder = null;
        const order = await Order.findOne({
          _id: candidate._id,
          orderStatus: "waiting_payment",
          "payment.method": "online",
          "payment.status": { $in: ["pending", "failed"] },
          "delivery.status": "none",
          ...timeoutFilter,
        } as any).session(session);
        if (!order) return;

        order.orderStatus = "cancelled";
        order.cancelledAt = new Date();
        appendOrderStatusHistory(
          order,
          "cancelled",
          undefined,
          "Cancelled automatically due to unpaid payment timeout",
        );

        await order.save({ session });
        const allItems = order.stores.flatMap((store) => store.items);
        await restoreOrderItemsStock(allItems, session);
        cancelledOrder = order;
      });
    } catch (err: any) {
      logger.error(
        { err: err?.message || String(err), orderId: String(candidate._id) },
        "[BackgroundJobs] Failed expiring unpaid order",
      );
    } finally {
      await session.endSession();
    }

    if (cancelledOrder) {
      const finalOrder = cancelledOrder as InstanceType<typeof Order>;
      expiredIds.push(String(finalOrder._id));
      await invalidateProductCache();
      await Promise.all(
        finalOrder.stores.map((s) => invalidateStoreDashboardCache(s.storeId)),
      );
      await jobQueue.enqueue<OrderNotifyJobPayload>("order.notify", {
        orderId: String(finalOrder._id),
        eventType: ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED,
      });
    }
  }

  return { expiredCount: expiredIds.length, orderIds: expiredIds };
}

export async function releaseEligiblePendingSplits(): Promise<{
  releasedOrders: number;
}> {
  // Filter delivered+paid orders via $lookup BEFORE $limit so non-delivered orders
  // can never starve eligible delivered orders out of the sweep batch.
  const eligibleRows: Array<{ _id: mongoose.Types.ObjectId }> =
    await PaymentSplit.aggregate([
      { $match: { status: "pending" } },
      { $group: { _id: "$orderId" } },
      {
        $lookup: {
          from: Order.collection.name,
          let: { oid: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$oid"] },
                orderStatus: "delivered",
                "payment.method": "online",
                "payment.status": "paid",
              },
            },
            { $project: { _id: 1 } },
          ],
          as: "orderDoc",
        },
      },
      { $match: { "orderDoc.0": { $exists: true } } },
      { $limit: MAX_SWEEP_BATCH },
      { $project: { _id: 1 } },
    ]);

  let releasedOrders = 0;
  for (const row of eligibleRows) {
    let releasedCount = 0;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        releasedCount = 0;
        releasedCount = await releaseOrderSplitsToAvailable({
          orderId: row._id,
          session,
        });
      });
      if (releasedCount > 0) {
        releasedOrders += 1;
      }
    } catch (err: any) {
      logger.error(
        { err: err?.message || String(err), orderId: String(row._id) },
        "[BackgroundJobs] Failed releasing splits for order",
      );
    } finally {
      await session.endSession();
    }
  }

  return { releasedOrders };
}

export async function runLedgerReconciliationCheck() {
  const summary = await getPlatformWalletOverview();
  const result = summary.ledgerInvariant;
  if (!result.isBalanced) {
    logger.error(
      { ledgerInvariant: result },
      "[BackgroundJobs] CRITICAL: Global ledger invariant check failed",
    );
  }
  return result;
}

export function registerBackgroundJobHandlers(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;

  jobQueue.registerHandler<SentEmailRecord>("email.send", async (payload) => {
    await sendEmail(payload);
  });

  jobQueue.registerHandler<OrderNotifyJobPayload>(
    "order.notify",
    async (payload) => {
      const order = await Order.findById(payload.orderId);
      if (!order) return;
      await notifyOrderEvent(order, payload.eventType);
    },
  );

  jobQueue.registerHandler<CreateNotificationInput>(
    "notification.create",
    async (payload) => {
      await createNotification(payload);
    },
  );

  jobQueue.registerHandler("maintenance.expire_unpaid_orders", async () => {
    await expireAbandonedOnlineOrders();
  });

  jobQueue.registerHandler("maintenance.release_eligible_splits", async () => {
    await releaseEligiblePendingSplits();
  });

  jobQueue.registerHandler("maintenance.reconcile_ledger", async () => {
    await runLedgerReconciliationCheck();
  });
}

export function startBackgroundSchedulers(): void {
  if (
    !environment.BACKGROUND_JOBS_ENABLED ||
    environment.NODE_ENV === "test" ||
    schedulerTimers.length > 0
  ) {
    return;
  }

  const every5Min = 5 * 60 * 1000;
  const every15Min = 15 * 60 * 1000;
  const everyHour = 60 * 60 * 1000;

  const t1 = setInterval(() => {
    void jobQueue.enqueue("maintenance.expire_unpaid_orders", {});
  }, every5Min);
  const t2 = setInterval(() => {
    void jobQueue.enqueue("maintenance.release_eligible_splits", {});
  }, every15Min);
  const t3 = setInterval(() => {
    void jobQueue.enqueue("maintenance.reconcile_ledger", {});
  }, everyHour);

  t1.unref();
  t2.unref();
  t3.unref();
  schedulerTimers = [t1, t2, t3];
}

export function stopBackgroundSchedulers(): void {
  for (const timer of schedulerTimers) {
    clearInterval(timer);
  }
  schedulerTimers = [];
}
