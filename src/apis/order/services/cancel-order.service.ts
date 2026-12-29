import mongoose, { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { mapOrderResponse } from "../../../utils/response-mappers";
import Order from "../models/order.model";
import { getOwnedOrderDocument } from "./order-shared.service";
import { appendOrderStatusHistory } from "./recompute-order-status.service";
import { restoreOrderItemsStock } from "../../products-and-variants/services/inventory.service";
import {
  invalidateProductCache,
  invalidateStoreDashboardCache,
} from "../../../services/cache-invalidation.util";
import { notifyOrderEvent } from "../../notifications/services/notify-order-event.service";
import { createNotification } from "../../notifications/services";
import {
  NotificationEntityType,
  NotificationEvent,
} from "../../notifications/constants/notification.constants";
import { ORDER_NOTIFICATION_EVENTS } from "../../notifications/constants/order-notification.constants";

export const cancelOrder = async (
  userId: ObjectId | string,
  orderId: ObjectId | string,
) => {
  let savedOrder: InstanceType<typeof Order> | null = null;
  let alreadyCancelled = false;
  let unassignedRiderId: string | null = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Reset outer state in case MongoDB retries this transaction on WriteConflict.
      savedOrder = null;
      alreadyCancelled = false;
      unassignedRiderId = null;

      const order = await getOwnedOrderDocument(
        String(userId),
        orderId,
        session,
      );

      if (order.orderStatus === "cancelled") {
        alreadyCancelled = true;
        savedOrder = order;
        return;
      }

      if (
        order.orderStatus === "delivered" ||
        order.delivery.status === "delivered"
      ) {
        throw new AppError("Delivered orders cannot be cancelled", 409);
      }

      if (["collecting", "on_the_way"].includes(order.delivery.status)) {
        throw new AppError("Order can no longer be cancelled", 409);
      }

      if (
        order.stores.some(
          (store) =>
            store.storeFulfillmentStatus === "picked_up" ||
            store.storeFulfillmentStatus === "delivered" ||
            Boolean(store.handedOverAt),
        )
      ) {
        throw new AppError(
          "Order can no longer be cancelled after store pickup",
          409,
        );
      }

      // If a rider was assigned but hasn't started collecting yet, unassign atomically on save.
      if (order.delivery.status === "assigned" && order.delivery.riderId) {
        unassignedRiderId = String(order.delivery.riderId);
        order.delivery.riderId = undefined;
        order.delivery.status = "none";
        order.delivery.assignedAt = undefined;
      }

      // Never fake a completed refund before a real gateway refund executes.
      if (
        order.payment.method === "online" &&
        order.payment.status === "paid"
      ) {
        order.payment.status = "refund_pending";
      }

      order.orderStatus = "cancelled";
      order.cancelledAt = new Date();
      appendOrderStatusHistory(
        order,
        "cancelled",
        String(userId),
        "Cancelled by customer",
      );

      // Save first so optimisticConcurrency blocks concurrent cancel/deliver/accept-partial races.
      await order.save({ session });

      const allItems = order.stores.flatMap((store) => store.items);
      await restoreOrderItemsStock(allItems, session);

      savedOrder = order;
    });
  } finally {
    await session.endSession();
  }

  if (!savedOrder) {
    throw new AppError("Order not found", 404);
  }

  const finalOrder = savedOrder as InstanceType<typeof Order>;

  if (alreadyCancelled) {
    return mapOrderResponse(finalOrder.toObject());
  }

  await invalidateProductCache();
  await Promise.all(
    finalOrder.stores.map((s) => invalidateStoreDashboardCache(s.storeId)),
  );

  await notifyOrderEvent(finalOrder, ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED);

  if (unassignedRiderId) {
    await createNotification({
      recipientId: unassignedRiderId,
      title: "Delivery Unassigned",
      message: `Order ${String(finalOrder._id)} was cancelled by the customer.`,
      type: NotificationEvent.order_cancelled,
      entityType: NotificationEntityType.delivery,
      entityId: finalOrder._id as any,
    }).catch((err: any) => {
      console.error(
        "[CancelOrder] Failed notifying unassigned rider:",
        err?.message || err,
      );
    });
  }

  return mapOrderResponse(finalOrder.toObject());
};
