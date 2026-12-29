import { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { getOwnedOrderDocument } from "./order-shared.service";
import { applyDerivedOrderStatus } from "./recompute-order-status.service";
import { notifyOrderEvent } from "../../notifications/services/notify-order-event.service";
import { ORDER_NOTIFICATION_EVENTS } from "../../notifications/constants/order-notification.constants";

export const acceptPartialOrder = async (
  userId: ObjectId | string,
  orderId: ObjectId | string,
) => {
  const order = await getOwnedOrderDocument(String(userId), orderId);

  if (order.orderStatus !== "waiting_customer_decision") {
    throw new AppError("Order is not waiting for customer decision", 409);
  }

  const missingItemIds = new Set(
    order.missingItems.map((item) => String(item.orderItemId)),
  );
  const storesWithMissingItems = new Set(
    order.missingItems.map((item) => String(item.storeId)),
  );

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

  const nextStatus = applyDerivedOrderStatus(
    order,
    String(userId),
    "Customer accepted partial order",
  );
  await order.save();

  if (
    nextStatus === "waiting_payment" ||
    nextStatus === "ready_for_delivery"
  ) {
    await notifyOrderEvent(order, ORDER_NOTIFICATION_EVENTS.ORDER_READY);
  }

  return mapOrderResponse(order.toObject());
};
