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

const ensureCartExists = async (uid: any) => {
  try {
    await Cart.findOneAndUpdate(
      { userId: uid } as any,
      { $setOnInsert: { userId: uid, items: [] } },
      { upsert: true, returnDocument: "after" },
    );
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }
};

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
  const { productId, variant, storeId, vid } = await findActiveVariant(variantId);

  const trackInventory = variant.trackInventory !== false;
  const availableStock = Number(variant.stock ?? 0);

  if (trackInventory && availableStock < quantity) {
    throw new AppError(
      `Insufficient stock available. Only ${Math.max(0, availableStock)} left in stock`,
      409,
    );
  }

  const effectiveCap = trackInventory
    ? Math.min(MAX_CART_ITEM_QUANTITY, availableStock)
    : MAX_CART_ITEM_QUANTITY;

  await ensureCartExists(uid);

  // Attempt atomic increment if variant already exists and stays within cap.
  const tryIncrement = () =>
    Cart.findOneAndUpdate(
      {
        userId: uid,
        items: {
          $elemMatch: {
            variantId: vid,
            quantity: { $lte: effectiveCap - quantity },
          },
        },
      } as any,
      { $inc: { "items.$.quantity": quantity } },
      { returnDocument: "after" },
    );

  const incremented = await tryIncrement();
  if (incremented) return incremented;

  // Attempt atomic push only if variant is not already present.
  const pushed = await Cart.findOneAndUpdate(
    {
      userId: uid,
      "items.variantId": { $ne: vid },
    } as any,
    {
      $push: {
        items: {
          productId,
          variantId: vid,
          storeId,
          quantity,
        },
      },
    },
    { returnDocument: "after" },
  );
  if (pushed) return pushed;

  // Another concurrent request pushed the variant between our checks; retry increment once.
  const retried = await tryIncrement();
  if (retried) return retried;

  if (trackInventory && availableStock < MAX_CART_ITEM_QUANTITY) {
    throw new AppError(
      `Insufficient stock available. Only ${Math.max(0, availableStock)} left in stock`,
      409,
    );
  }

  throw new AppError(
    `Maximum quantity per item is ${MAX_CART_ITEM_QUANTITY}`,
    400,
  );
};
