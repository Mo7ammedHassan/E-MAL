import Order from "../../order/models/order.model";
import mongoose, { ObjectId } from "mongoose";
import { Role } from "../../auth/models/user.model";
import { ensureStoreForOwner } from "../products/services/shared/ensure-store-for-owner.util";
import { mapStoreOrderResponse } from "../../../utils/response-mappers";
import { toStoreScopedOrder } from "../../order/services/order-shared.service";

/**
 * Get orders for a specific store (owner/admin).
 */
export const getMyOrders = async (
  storeId: ObjectId | string,
  ownerId: ObjectId | string,
  userRole?: Role,
): Promise<any[]> => {
  const { sid } = await ensureStoreForOwner(
    String(storeId),
    ownerId,
    userRole,
  );
  const orders = await Order.find({
    "stores.storeId": sid as any,
  })
    .sort({ createdAt: -1 })
    .lean();

  return orders.map((order) =>
    mapStoreOrderResponse(toStoreScopedOrder(order, sid), sid),
  );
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
