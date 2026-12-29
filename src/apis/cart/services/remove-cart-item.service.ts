import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";

export const removeCartItem = async (
  userId: ObjectId | string,
  variantId: ObjectId | string,
) => {
  const uid = toObjectId(String(userId), "userId");
  const vid = toObjectId(String(variantId), "variantId");

  const cart: any = await Cart.findOne({ userId: uid } as any);
  if (!cart) throw new AppError("Cart not found", 404);

  const before = cart.items.length;
  cart.items = cart.items.filter(
    (i: any) => i.variantId?.toString() !== vid.toString(),
  );
  if (cart.items.length === before) {
    throw new AppError("Item not found in cart", 404);
  }

  await cart.save();
  return cart;
};
