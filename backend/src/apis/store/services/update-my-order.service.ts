import { ObjectId } from "mongoose";
import { Role } from "../../auth/models/user.model";
import { updateOrderStoreStatus } from "../../order/services/update-order-store-status.service";
import { UpdateStoreOrderInput } from "../validations/store-order.validation";

/**
 * Update a store section inside an order (owner/admin).
 */
export const updateMyOrder = async (
  storeId: string,
  orderId: string,
  ownerId: ObjectId | string,
  updates: UpdateStoreOrderInput,
  userRole?: Role,
) => {
  return updateOrderStoreStatus({
    storeId,
    orderId,
    ownerId: ownerId as any,
    userRole,
    status: updates.status,
    rejectionReason: updates.rejectionReason,
    missingItems: updates.missingItems,
  });
};
