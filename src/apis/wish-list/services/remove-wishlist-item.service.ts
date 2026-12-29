import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { buildOwnerFilter, OwnerInput } from "../../../utils/cart-owner.util";

export const removeItemFromWishList = async (
  owner: OwnerInput,
  variantId: ObjectId | string,
) => {
  const filter = buildOwnerFilter(owner);
  const vid = toObjectId(String(variantId), "variantId");

  const list: any = await WishList.findOne(filter as any);
  if (!list) throw new AppError("Wishlist not found", 404);

  const before = list.items.length;
  list.items = list.items.filter(
    (i: any) => i.variantId?.toString() !== vid.toString(),
  );
  if (list.items.length === before) {
    throw new AppError("Item not found in wishlist", 404);
  }

  await list.save();
  return list;
};
