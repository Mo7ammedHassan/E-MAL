import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import AppError from "../../../utils/app-error";
import { findActiveVariant } from "../../../utils/find-active-variant.util";
import { buildOwnerFilter, buildOwnerQuery, OwnerScope } from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";
import { MAX_CART_ITEM_QUANTITY } from "../validations/cart.validation";

type AddCartItemParams = {
  variantId: ObjectId | string;
  quantity?: number;
} & (
  | { userId: ObjectId | string; sessionId?: undefined }
  | { sessionId: ObjectId | string; userId?: undefined }
  | { owner: OwnerScope; userId?: undefined; sessionId?: undefined }
);

const ensureCartExists = async (
  queryFilter: Record<string, unknown>,
  insertFields: { userId: any } | { sessionId: any },
) => {
  try {
    await Cart.findOneAndUpdate(
      queryFilter as any,
      { $setOnInsert: { ...insertFields, items: [] } },
      { upsert: true, returnDocument: "after" },
    );
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }
};

export const addItemToCart = async (params: AddCartItemParams) => {
  const { variantId, quantity = 1 } = params;
  const ownerInput =
    "owner" in params && params.owner
      ? params.owner
      : "sessionId" in params && params.sessionId
        ? { sessionId: params.sessionId }
        : { userId: (params as any).userId };
  const queryFilter = buildOwnerQuery(ownerInput);
  const insertFields = buildOwnerFilter(ownerInput);

  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError("Quantity must be at least 1", 400);
  }
  if (quantity > MAX_CART_ITEM_QUANTITY) {
    throw new AppError(
      `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`,
      400,
    );
  }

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

  await ensureCartExists(queryFilter, insertFields);

  const tryIncrement = () =>
    Cart.findOneAndUpdate(
      {
        ...queryFilter,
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
  if (incremented) {
    await invalidateStoreDashboardCache(storeId);
    return incremented;
  }

  const pushed = await Cart.findOneAndUpdate(
    {
      ...queryFilter,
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
  if (pushed) {
    await invalidateStoreDashboardCache(storeId);
    return pushed;
  }

  const retried = await tryIncrement();
  if (retried) {
    await invalidateStoreDashboardCache(storeId);
    return retried;
  }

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
