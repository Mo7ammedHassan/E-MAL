import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { buildOwnerQuery, OwnerInput } from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";

export const removeCartItem = async (
  owner: OwnerInput,
  variantId: ObjectId | string,
) => {
  const filter = buildOwnerQuery(owner);
  const vid = toObjectId(String(variantId), "variantId");

  const cart: any = await Cart.findOne(filter as any);
  if (!cart) throw new AppError("Cart not found", 404);

  const before = cart.items.length;
  const removed = cart.items.find(
    (i: any) => i.variantId?.toString() === vid.toString(),
  );
  cart.items = cart.items.filter(
    (i: any) => i.variantId?.toString() !== vid.toString(),
  );
  if (cart.items.length === before) {
    throw new AppError("Item not found in cart", 404);
  }

  await cart.save();
  if (removed?.storeId) {
    await invalidateStoreDashboardCache(removed.storeId);
  }
  return cart;
};
