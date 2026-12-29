import { ObjectId } from "mongoose";
import Order from "../models/order.model";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";

export const getUserOrders = async (
  userId: ObjectId | string,
  pagination?: PaginationInput,
) => {
  const uid = toObjectId(String(userId), "userId");
  const { page, limit, skip } = resolvePagination(pagination);
  const filter = { userId: uid } as any;

  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map((order) => mapOrderResponse(order)),
    ...buildPaginationMeta(total, page, limit),
  };
};
