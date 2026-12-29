import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { findActiveVariant } from "../../../utils/find-active-variant.util";
import { toObjectId } from "../../../utils/to-object-id.util";
import { MAX_CART_ITEM_QUANTITY } from "../validations/cart.validation";

interface AddCartItemParams {
  userId: ObjectId | string;
  variantId: ObjectId | string;
  quantity?: number;
}

export const addItemToCart = async (params: AddCartItemParams) => {
  const { userId, variantId, quantity = 1 } = params;
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError("Quantity must be at least 1", 400);
  }
  if (quantity > MAX_CART_ITEM_QUANTITY) {
    throw new AppError(
      `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`,
      400,
    );
  }

  const uid = toObjectId(String(userId), "userId");
  const { productId, storeId, vid } = await findActiveVariant(variantId);

  const cart: any = await Cart.findOne({ userId: uid } as any);
  if (!cart) {
    return Cart.create({
      userId: uid,
      items: [
        {
          productId,
          variantId: vid,
          storeId,
          quantity,
        },
      ],
    } as any);
  }

  const existing = cart.items.find(
    (i: any) => i.variantId?.toString() === vid.toString(),
  );
  if (existing) {
    const nextQty = existing.quantity + quantity;
    if (nextQty > MAX_CART_ITEM_QUANTITY) {
      throw new AppError(
        `Maximum quantity per item is ${MAX_CART_ITEM_QUANTITY}`,
        400,
      );
    }
    existing.quantity = nextQty;
  } else {
    cart.items.push({
      productId,
      variantId: vid,
      storeId,
      quantity,
    });
  }

  await cart.save();
  return cart;
};
