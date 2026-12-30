import { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import logger from "../../../utils/logger";
import { createNotification } from "../../notifications/services";
import {
  NotificationEntityType,
  NotificationEvent,
} from "../../notifications/constants/notification.constants";
import { getOwnedOrderDocument } from "./order-shared.service";
import { generateDeliveryOtp } from "./update-order-delivery-status.service";

/**
 * Allows the owning customer to regenerate a fresh 6-digit delivery
 * confirmation code (resets attempt counter and expiry) while order is on_the_way.
 */
export const regenerateDeliveryOtp = async (
  userId: ObjectId | string,
  orderId: ObjectId | string,
) => {
  const order = await getOwnedOrderDocument(String(userId), orderId);

  if (order.orderStatus === "delivered" || order.delivery.status === "delivered") {
    throw new AppError("Order has already been delivered", 409);
  }
  if (order.orderStatus === "cancelled") {
    throw new AppError("Cancelled orders do not have a delivery code", 409);
  }
  if (order.delivery.status !== "on_the_way") {
    throw new AppError(
      "Delivery confirmation code is only available while order is on the way",
      409,
    );
  }

  const otp = generateDeliveryOtp();
  order.delivery.confirmationOtpHash = otp.hash;
  order.delivery.confirmationOtpExpiresAt = otp.expiresAt;
  order.delivery.confirmationOtpAttempts = 0;
  await order.save();

  await createNotification({
    recipientId: String(order.userId),
    title: "New Delivery Confirmation Code",
    message: `Your new confirmation code for order ${String(order._id)} is ${otp.code}. Share it with the rider upon receipt.`,
    skipExternalChannels: true,
    type: NotificationEvent.out_for_delivery,
    entityType: NotificationEntityType.order,
    entityId: order._id as any,
  }).catch((err: any) => {
    logger.error(
      { err: err?.message || String(err), orderId: String(order._id) },
      "[DeliveryOTP] Failed notifying customer with regenerated code",
    );
  });

  return {
    message: "Delivery confirmation code regenerated",
    confirmationCode: otp.code,
    expiresAt: otp.expiresAt,
  };
};
