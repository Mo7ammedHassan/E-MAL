import mongoose, { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { mapOrderResponse } from "../../../utils/response-mappers";
import Order, {
  IOrderStoreItem,
  OrderStatus,
} from "../models/order.model";
import { getOwnedOrderDocument } from "./order-shared.service";
import { applyDerivedOrderStatus } from "./recompute-order-status.service";
import { restoreOrderItemsStock } from "../../products-and-variants/services/inventory.service";
import { notifyOrderEvent } from "../../notifications/services/notify-order-event.service";
import { ORDER_NOTIFICATION_EVENTS } from "../../notifications/constants/order-notification.constants";

export const acceptPartialOrder = async (
  userId: ObjectId | string,
  orderId: ObjectId | string,
) => {
  let savedOrder: InstanceType<typeof Order> | null = null;
  let nextStatus: OrderStatus | null = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      savedOrder = null;
      nextStatus = null;

      const order = await getOwnedOrderDocument(
        String(userId),
        orderId,
        session,
      );

      if (order.orderStatus !== "waiting_customer_decision") {
        throw new AppError("Order is not waiting for customer decision", 409);
      }

      const missingItemIds = new Set(
        order.missingItems.map((item) => String(item.orderItemId)),
      );
      const storesWithMissingItems = new Set(
        order.missingItems.map((item) => String(item.storeId)),
      );

      // Snapshot removed items BEFORE mutating order.stores so stock restoration is exact.
      const removedItems: IOrderStoreItem[] = [];
      for (const store of order.stores) {
        const isFullStoreRejection =
          store.status === "rejected" &&
          !storesWithMissingItems.has(String(store.storeId));

        if (isFullStoreRejection) {
          removedItems.push(...store.items);
          continue;
        }

        for (const item of store.items) {
          if (missingItemIds.has(String(item._id))) {
            removedItems.push(item);
          }
        }
      }

      order.stores = order.stores
        .filter((store) => {
          // Full store rejection (no specific missingItems) drops the entire store section.
          if (
            store.status === "rejected" &&
            !storesWithMissingItems.has(String(store.storeId))
          ) {
            return false;
          }
          return true;
        })
        .map((store) => {
          const nextItems = store.items.filter(
            (item) => !missingItemIds.has(String(item._id)),
          );

          store.items = nextItems;

          if (store.status === "rejected") {
            store.status = nextItems.length > 0 ? "pending" : store.status;
            store.rejectionReason = undefined;
          }

          return store;
        })
        .filter((store) => store.items.length > 0);

      if (order.stores.length === 0) {
        throw new AppError(
          "No items remain after removing missing items. Cancel the order instead.",
          409,
        );
      }

      order.missingItems = [];

      nextStatus = applyDerivedOrderStatus(
        order,
        String(userId),
        "Customer accepted partial order",
      );

      // Save first so optimisticConcurrency guards against concurrent mutations.
      await order.save({ session });
      await restoreOrderItemsStock(removedItems, session);

      savedOrder = order;
    });
  } finally {
    await session.endSession();
  }

  if (!savedOrder) {
    throw new AppError("Order not found", 404);
  }

  const finalOrder = savedOrder as InstanceType<typeof Order>;

  if (
    nextStatus === "waiting_payment" ||
    nextStatus === "ready_for_delivery"
  ) {
    await notifyOrderEvent(finalOrder, ORDER_NOTIFICATION_EVENTS.ORDER_READY);
  }

  return mapOrderResponse(finalOrder.toObject());
};
