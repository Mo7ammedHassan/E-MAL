import { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { getOwnedOrderDocument } from "./order-shared.service";
import { appendOrderStatusHistory } from "./recompute-order-status.service";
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
  const order = await getOwnedOrderDocument(String(userId), orderId);

  if (order.orderStatus === "cancelled") {
    return mapOrderResponse(order.toObject());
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

  // If a rider was assigned but hasn't started collecting yet, unassign atomically on save.
  let unassignedRiderId: string | null = null;
  if (order.delivery.status === "assigned" && order.delivery.riderId) {
    unassignedRiderId = String(order.delivery.riderId);
    order.delivery.riderId = undefined;
    order.delivery.status = "none";
    order.delivery.assignedAt = undefined;
  }

  // Never fake a completed refund before a real gateway refund executes.
  if (order.payment.method === "online" && order.payment.status === "paid") {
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
  await order.save();

  await notifyOrderEvent(order, ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED);

  if (unassignedRiderId) {
    await createNotification({
      recipientId: unassignedRiderId,
      title: "Delivery Unassigned",
      message: `Order ${String(order._id)} was cancelled by the customer.`,
      type: NotificationEvent.order_cancelled,
      entityType: NotificationEntityType.delivery,
      entityId: order._id as any,
    }).catch((err: any) => {
      console.error(
        "[CancelOrder] Failed notifying unassigned rider:",
        err?.message || err,
      );
    });
  }

  return mapOrderResponse(order.toObject());
};
