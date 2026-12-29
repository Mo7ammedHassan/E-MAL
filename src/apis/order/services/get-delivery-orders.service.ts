import { ObjectId } from "mongoose";
import Order from "../models/order.model";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { Role } from "../../auth/models/user.model";

const MASKED_VALUE = "Hidden until assigned";

export const getDeliveryOrders = async (
  userId: ObjectId | string,
  role: Role,
) => {
  const filter: any = {
    orderStatus: { $in: ["ready_for_delivery", "out_for_delivery"] },
  };

  if (role === Role.FULFILLMENT) {
    filter.$or = [
      { "delivery.riderId": userId },
      { orderStatus: "ready_for_delivery", "delivery.status": "none" },
    ];
  }

  const orders = await Order.find(filter).sort({ createdAt: -1 }).lean();

  return orders.map((order) => {
    const mapped = mapOrderResponse(order);

    // Mask buyer PII on unassigned orders for riders until claimed/assigned.
    if (
      role === Role.FULFILLMENT &&
      mapped.delivery?.status === "none" &&
      mapped.buyerSnapshot
    ) {
      mapped.buyerSnapshot = {
        ...mapped.buyerSnapshot,
        name: MASKED_VALUE,
        phone: MASKED_VALUE,
        address: {
          ...mapped.buyerSnapshot.address,
          street: MASKED_VALUE,
        },
      };
    }

    return mapped;
  });
};
