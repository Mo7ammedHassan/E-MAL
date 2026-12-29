import Order from "../../order/models/order.model";
import mongoose, { ObjectId } from "mongoose";
import { Role } from "../../auth/models/user.model";
import { ensureStoreForOwner } from "../products/services/shared/ensure-store-for-owner.util";
import { mapStoreOrderResponse } from "../../../utils/response-mappers";
import { toStoreScopedOrder } from "../../order/services/order-shared.service";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";

/**
 * Get orders for a specific store (owner/admin) with bounded pagination.
 */
export const getMyOrders = async (
  storeId: ObjectId | string,
  ownerId: ObjectId | string,
  userRole?: Role,
  pagination?: PaginationInput,
) => {
  const { sid } = await ensureStoreForOwner(
    String(storeId),
    ownerId,
    userRole,
  );
  const { page, limit, skip } = resolvePagination(pagination);
  const filter = {
    "stores.storeId": sid as any,
  };

  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map((order) =>
      mapStoreOrderResponse(toStoreScopedOrder(order, sid), sid),
    ),
    ...buildPaginationMeta(total, page, limit),
  };
};

/**
 * Get order count by store (for stats)
 */
export const getOrderCount = async (
  storeId: ObjectId | string,
): Promise<number> => {
  const objectId =
    typeof storeId === "string"
      ? new mongoose.Types.ObjectId(storeId)
      : storeId;
  return Order.countDocuments({
    "stores.storeId": objectId as any,
  });
};
