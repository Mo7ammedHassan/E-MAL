import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { buildOwnerQuery, OwnerInput } from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";

export const removeItemFromWishList = async (
  owner: OwnerInput,
  variantId: ObjectId | string,
) => {
  const filter = buildOwnerQuery(owner);
  const vid = toObjectId(String(variantId), "variantId");

  const previous: any = await WishList.findOneAndUpdate(
    { ...filter, "items.variantId": vid } as any,
    { $pull: { items: { variantId: vid } } },
    { returnDocument: "before" },
  );

  if (!previous) {
    const exists = await WishList.exists(filter as any);
    if (!exists) throw new AppError("Wishlist not found", 404);
    throw new AppError("Item not found in wishlist", 404);
  }

  const removed = previous.items.find(
    (i: any) => i.variantId?.toString() === vid.toString(),
  );
  if (removed?.storeId) {
    await invalidateStoreDashboardCache(removed.storeId);
  }

  const updated = await WishList.findOne(filter as any);
  return updated;
};
