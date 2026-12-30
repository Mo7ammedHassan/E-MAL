import { ObjectId } from "mongoose";
import Order from "../models/order.model";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { Role } from "../../auth/models/user.model";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";

const MASKED_VALUE = "Hidden until assigned";

export const getDeliveryOrders = async (
  userId: ObjectId | string,
  role: Role,
  pagination?: PaginationInput,
) => {
  const { page, limit, skip } = resolvePagination(pagination);
  const filter: any = {
    orderStatus: { $in: ["ready_for_delivery", "out_for_delivery"] },
  };

  if (role === Role.FULFILLMENT) {
    const uid = toObjectId(String(userId), "userId");
    filter.$or = [
      { "delivery.riderId": uid },
      { orderStatus: "ready_for_delivery", "delivery.status": "none" },
    ];
  }

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .select("-__v -payment.processedWebhookEventIds")
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  const mappedOrders = orders.map((order) => {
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

  return {
    orders: mappedOrders,
    ...buildPaginationMeta(total, page, limit),
  };
};
