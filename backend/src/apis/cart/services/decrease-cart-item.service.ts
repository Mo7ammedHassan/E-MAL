import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { buildOwnerQuery, OwnerScope } from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";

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
      ? buildOwnerQuery(params.owner)
      : "sessionId" in params && params.sessionId
        ? buildOwnerQuery({ sessionId: params.sessionId })
        : buildOwnerQuery({ userId: (params as any).userId });
  const vid = toObjectId(String(variantId), "variantId");

  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError("Quantity must be at least 1", 400);
  }

  // Retry briefly if a concurrent add/increase changes quantity between steps 1 and 2.
  for (let attempt = 0; attempt < 3; attempt++) {
    // Step 1: Atomically decrement when remaining quantity stays >= 1.
    const decremented: any = await Cart.findOneAndUpdate(
      {
        ...filter,
        items: { $elemMatch: { variantId: vid, quantity: { $gt: quantity } } },
      } as any,
      { $inc: { "items.$.quantity": -quantity } },
      { returnDocument: "after" },
    );

    if (decremented) {
      const updatedItem = decremented.items.find(
        (i: any) => i.variantId?.toString() === vid.toString(),
      );
      if (updatedItem?.storeId) {
        await invalidateStoreDashboardCache(updatedItem.storeId);
      }
      return decremented;
    }

    // Step 2: Atomically remove when decrement reduces quantity to <= 0.
    const previousRemoved: any = await Cart.findOneAndUpdate(
      {
        ...filter,
        items: { $elemMatch: { variantId: vid, quantity: { $lte: quantity } } },
      } as any,
      { $pull: { items: { variantId: vid } } },
      { returnDocument: "before" },
    );

    if (previousRemoved) {
      const removedItem = previousRemoved.items.find(
        (i: any) => i.variantId?.toString() === vid.toString(),
      );
      if (removedItem?.storeId) {
        await invalidateStoreDashboardCache(removedItem.storeId);
      }
      const updated = await Cart.findOne(filter as any);
      return updated;
    }

    const itemStillExists = await Cart.exists({
      ...filter,
      "items.variantId": vid,
    } as any);
    if (!itemStillExists) break;
  }

  const exists = await Cart.exists(filter as any);
  if (!exists) throw new AppError("Cart not found", 404);
  throw new AppError("Item not found in cart", 404);
};
