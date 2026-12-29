import Order from "../../order/models/order.model";
import mongoose, { ObjectId } from "mongoose";
import { Role } from "../../auth/models/user.model";
import { ensureStoreForOwnerLean } from "../products/services/shared/ensure-store-for-owner.util";
import { mapStoreOrderResponse } from "../../../utils/response-mappers";
import { toStoreScopedOrder } from "../../order/services/order-shared.service";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import {
  buildStoreOrderCountsPipeline,
  buildStoreViewMatchFilter,
  formatStoreOrderCountsFacet,
  StoreOrderFilterView,
  StoreOrderViewCounts,
} from "./store-order-workspace.util";

const STORE_ORDER_PROJECTION =
  "stores missingItems orderStatus delivery.status statusHistory createdAt updatedAt";

/**
 * Get orders for a specific store (owner/admin) with operational view filtering
 * and bounded pagination.
 */
export const getMyOrders = async (
  storeId: ObjectId | string,
  ownerId: ObjectId | string,
  userRole?: Role,
  pagination?: PaginationInput,
  options?: { view?: StoreOrderFilterView },
) => {
  const { sid } = await ensureStoreForOwnerLean(
    String(storeId),
    ownerId,
    userRole,
  );
  const { page, limit, skip } = resolvePagination(pagination);
  const view = options?.view ?? "all";
  const filter = buildStoreViewMatchFilter(sid, view);

  const [orders, total] = await Promise.all([
    Order.find(filter as any)
      .select(STORE_ORDER_PROJECTION)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter as any),
  ]);

  return {
    orders: orders.map((order) =>
      mapStoreOrderResponse(toStoreScopedOrder(order, sid), sid),
    ),
    view,
    ...buildPaginationMeta(total, page, limit),
  };
};

/**
 * Get live badge counts for each store operational view in a single $facet aggregation.
 */
export const getMyOrdersCounts = async (
  storeId: ObjectId | string,
  ownerId: ObjectId | string,
  userRole?: Role,
): Promise<{ counts: StoreOrderViewCounts }> => {
  const { sid } = await ensureStoreForOwnerLean(
    String(storeId),
    ownerId,
    userRole,
  );
  const rows = await Order.aggregate(buildStoreOrderCountsPipeline(sid));
  return {
    counts: formatStoreOrderCountsFacet(rows[0]),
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
