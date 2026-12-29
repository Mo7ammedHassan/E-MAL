import mongoose, { ObjectId } from "mongoose";
import { Role } from "../../../auth/models/user.model";
import AppError from "../../../../utils/app-error";
import { Product } from "../../../products-and-variants/model/products-and-variants.model";
import Cart from "../../../cart/models/cart.model";
import WishList from "../../../wish-list/models/wish-list.model";
import { ensureStoreForOwner } from "./shared/ensure-store-for-owner.util";
import { toObjectId } from "../../../../utils/to-object-id.util";
import { invalidateProductCache } from "../../../../services/cache-invalidation.util";

/**
 * Soft-delete (deactivate) a store product and remove it from carts/wishlists.
 */
export const deleteMyStoreProduct = async (
  storeId: string,
  productId: string,
  ownerId: ObjectId | string,
  userRole?: Role,
) => {
  const { sid } = await ensureStoreForOwner(storeId, ownerId, userRole);
  const pid = toObjectId(productId, "productId");

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const product = await Product.findOneAndUpdate(
        { _id: pid, storeId: sid } as any,
        { $set: { isActive: false } },
        { returnDocument: "after", session },
      );

      if (!product) {
        throw new AppError("Product not found", 404);
      }

      await Cart.updateMany(
        { "items.productId": pid } as any,
        { $pull: { items: { productId: pid } } },
        { session },
      );

      await WishList.updateMany(
        { "items.productId": pid } as any,
        { $pull: { items: { productId: pid } } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  await invalidateProductCache(sid);
};
