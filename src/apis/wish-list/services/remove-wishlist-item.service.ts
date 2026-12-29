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

  const list: any = await WishList.findOne(filter as any);
  if (!list) throw new AppError("Wishlist not found", 404);

  const before = list.items.length;
  const removed = list.items.find(
    (i: any) => i.variantId?.toString() === vid.toString(),
  );
  list.items = list.items.filter(
    (i: any) => i.variantId?.toString() !== vid.toString(),
  );
  if (list.items.length === before) {
    throw new AppError("Item not found in wishlist", 404);
  }

  await list.save();
  if (removed?.storeId) {
    await invalidateStoreDashboardCache(removed.storeId);
  }
  return list;
};
