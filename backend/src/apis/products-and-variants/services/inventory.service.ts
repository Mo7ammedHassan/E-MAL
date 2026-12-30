import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import logger from "../../../utils/logger";
import { Product } from "../model/products-and-variants.model";

export interface DecrementVariantStockParams {
  productId: mongoose.Types.ObjectId;
  variantId: mongoose.Types.ObjectId;
  quantity: number;
  productName: string;
}

export interface OrderItemStockRef {
  productId: mongoose.Types.ObjectId | string;
  variantId: mongoose.Types.ObjectId | string;
  quantity: number;
  inventoryDeducted?: boolean;
}

export interface OrderStoreSalesRef {
  items: Array<{
    productId: mongoose.Types.ObjectId | string;
    quantity: number;
  }>;
}

/**
 * Atomically decrements variant stock inside a transaction only when
 * the product is active and the variant has enough remaining stock.
 */
export const decrementVariantStockOrThrow = async (
  params: DecrementVariantStockParams,
  session: mongoose.ClientSession,
) => {
  const updated = await Product.findOneAndUpdate(
    {
      _id: params.productId,
      isActive: true,
      variants: {
        $elemMatch: {
          _id: params.variantId,
          stock: { $gte: params.quantity },
        },
      },
    } as any,
    {
      $inc: { "variants.$.stock": -params.quantity, __v: 1 },
    },
    { session, returnDocument: "after" },
  ).lean();

  if (!updated) {
    throw new AppError(`Insufficient stock for ${params.productName}`, 409);
  }
};

/**
 * Restores variant stock for order items whose inventory was actually
 * deducted at checkout (`inventoryDeducted === true`). Runs sequentially
 * on the provided ClientSession (MongoDB Node driver v7 requirement).
 */
export const restoreOrderItemsStock = async (
  items: OrderItemStockRef[],
  session: mongoose.ClientSession,
) => {
  const qtyByVariantKey = new Map<
    string,
    {
      productId: mongoose.Types.ObjectId;
      variantId: mongoose.Types.ObjectId;
      quantity: number;
    }
  >();

  for (const item of items) {
    if (item.inventoryDeducted !== true) continue;
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty <= 0) continue;

    const productIdStr = String(item.productId);
    const variantIdStr = String(item.variantId);
    const key = `${productIdStr}:${variantIdStr}`;

    const existing = qtyByVariantKey.get(key);
    if (existing) {
      existing.quantity += qty;
    } else {
      qtyByVariantKey.set(key, {
        productId: new mongoose.Types.ObjectId(productIdStr),
        variantId: new mongoose.Types.ObjectId(variantIdStr),
        quantity: qty,
      });
    }
  }

  for (const entry of qtyByVariantKey.values()) {
    const res = await Product.updateOne(
      {
        _id: entry.productId,
        "variants._id": entry.variantId,
      } as any,
      { $inc: { "variants.$.stock": entry.quantity, __v: 1 } },
      { session },
    );
    if (res.matchedCount === 0) {
      logger.warn(
        {
          quantity: entry.quantity,
          variantId: String(entry.variantId),
          productId: String(entry.productId),
        },
        "[Inventory] Could not restore variant stock (not found)",
      );
    }
  }
};

/**
 * Increments `Product.salesCount` for each delivered product across all
 * remaining store slices. Runs sequentially on the provided ClientSession.
 */
export const incrementOrderProductsSalesCount = async (
  stores: OrderStoreSalesRef[],
  session: mongoose.ClientSession,
) => {
  const qtyByProductId = new Map<string, number>();

  for (const store of stores || []) {
    for (const item of store.items || []) {
      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty <= 0) continue;
      const pid = String(item.productId);
      qtyByProductId.set(pid, (qtyByProductId.get(pid) ?? 0) + qty);
    }
  }

  for (const [productIdStr, totalQty] of qtyByProductId.entries()) {
    await Product.updateOne(
      { _id: new mongoose.Types.ObjectId(productIdStr) } as any,
      { $inc: { salesCount: totalQty, __v: 1 } },
      { session },
    );
  }
};
