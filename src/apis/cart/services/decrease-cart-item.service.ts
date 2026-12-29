import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { buildOwnerFilter, OwnerScope } from "../../../utils/cart-owner.util";

type DecreaseCartItemParams = {
  variantId: ObjectId | string;
  quantity?: number;
} & (
  | { userId: ObjectId | string; sessionId?: undefined }
  | { sessionId: ObjectId | string; userId?: undefined }
  | { owner: OwnerScope; userId?: undefined; sessionId?: undefined }
);

export const decreaseCartItem = async (params: DecreaseCartItemParams) => {
  const { variantId, quantity = 1 } = params;
  const filter =
    "owner" in params && params.owner
      ? buildOwnerFilter(params.owner)
      : "sessionId" in params && params.sessionId
        ? buildOwnerFilter({ sessionId: params.sessionId })
        : buildOwnerFilter({ userId: (params as any).userId });
  const vid = toObjectId(String(variantId), "variantId");

  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError("Quantity must be at least 1", 400);
  }

  const cart: any = await Cart.findOne(filter as any);
  if (!cart) throw new AppError("Cart not found", 404);

  const itemIndex = cart.items.findIndex(
    (item: any) => item.variantId?.toString() === vid.toString(),
  );

  if (itemIndex === -1) {
    throw new AppError("Item not found in cart", 404);
  }

  const item = cart.items[itemIndex];
  item.quantity -= quantity;

  if (item.quantity <= 0) {
    cart.items.splice(itemIndex, 1);
  }

  await cart.save();
  return cart;
};
