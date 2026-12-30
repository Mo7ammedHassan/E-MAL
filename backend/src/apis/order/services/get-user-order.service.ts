import { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { mapOrderResponse } from "../../../utils/response-mappers";
import Order from "../models/order.model";
import { toOrderObjectId } from "./order-shared.service";

export const getUserOrder = async (
  userId: ObjectId | string,
  orderId: ObjectId | string,
) => {
  const uid = toOrderObjectId(userId, "userId");
  const oid = toOrderObjectId(orderId, "orderId");

  const order = await Order.findOne({ _id: oid, userId: uid } as any)
    .select("-__v -payment.processedWebhookEventIds")
    .lean();

  if (!order) {
    throw new AppError("Order not found", 404);
  }

  return mapOrderResponse(order);
};
