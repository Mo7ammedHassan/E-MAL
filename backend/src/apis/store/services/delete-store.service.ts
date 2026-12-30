import mongoose, { ObjectId } from "mongoose";
import Store from "../models/store.model";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import Cart from "../../cart/models/cart.model";
import WishList from "../../wish-list/models/wish-list.model";
import Order from "../../order/models/order.model";
import { Role } from "../../auth/models/user.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { invalidateStoreCache } from "../../../services/cache-invalidation.util";

/**
 * Soft delete store (mark as inactive) for owner or admin.
 */
export const softDeleteStore = async (
  storeId: ObjectId | string,
  ownerId: ObjectId | string,
  userRole?: Role,
): Promise<{ message: string }> => {
  const sid = toObjectId(String(storeId), "storeId");
  const store = await Store.findById(sid);

  if (!store) {
    throw new AppError("Store not found", 404);
  }

  if (
    userRole !== Role.ADMIN &&
    store.ownerId.toString() !== ownerId.toString()
  ) {
    throw new AppError("You are not authorized to delete this store", 403);
  }

  store.isActive = false;
  await (store as any).save();
  await invalidateStoreCache(store._id);

  return { message: "Store deactivated successfully" };
};

/**
 * Admin soft-delete store with cascading deactivation of products and cleanup
 * from carts/wishlists. Blocked if the store has open orders.
 */
export const hardDeleteStore = async (
  storeId: ObjectId | string,
): Promise<{ message: string }> => {
  const sid = toObjectId(String(storeId), "storeId");

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const hasOpenOrders = await Order.exists({
        "stores.storeId": sid,
        orderStatus: { $nin: ["delivered", "cancelled"] },
      } as any).session(session);

      if (hasOpenOrders) {
        throw new AppError("Cannot delete store while it has open orders", 409);
      }

      const store = await Store.findOneAndUpdate(
        { _id: sid, deletedAt: null } as any,
        { $set: { deletedAt: new Date(), isActive: false } },
        { returnDocument: "after", session },
      );

      if (!store) {
        throw new AppError("Store not found", 404);
      }

      await Product.updateMany(
        { storeId: sid } as any,
        { $set: { isActive: false } },
        { session },
      );

      await Cart.updateMany(
        { "items.storeId": sid } as any,
        { $pull: { items: { storeId: sid } } },
        { session },
      );

      await WishList.updateMany(
        { "items.storeId": sid } as any,
        { $pull: { items: { storeId: sid } } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  await invalidateStoreCache(sid);

  return { message: "Store deactivated and soft-deleted successfully" };
};
