import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";

interface DecreaseCartItemParams {
  userId: ObjectId | string;
  variantId: ObjectId | string;
  quantity?: number;
}

export const decreaseCartItem = async (params: DecreaseCartItemParams) => {
  const { userId, variantId, quantity = 1 } = params;
  const uid = toObjectId(String(userId), "userId");
  const vid = toObjectId(String(variantId), "variantId");

  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError("Quantity must be at least 1", 400);
  }

  const cart: any = await Cart.findOne({ userId: uid } as any);
  if (!cart) throw new AppError("Cart not found", 404);

  const itemIndex = cart.items.findIndex(
    (item: any) => item.variantId?.toString() === vid.toString(),
  );

  if (itemIndex === -1) {
    throw new AppError("Item not found in cart", 404);
  }

  // Allow decreasing/removing stale, deactivated, or deleted product items.
  const item = cart.items[itemIndex];
  item.quantity -= quantity;

  if (item.quantity <= 0) {
    cart.items.splice(itemIndex, 1);
  }

  await cart.save();
  return cart;
};
