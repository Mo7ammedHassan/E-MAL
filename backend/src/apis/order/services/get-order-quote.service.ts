import mongoose from "mongoose";
import Address from "../../address/model/address.model";
import Cart from "../../cart/models/cart.model";
import { buildOwnerQuery } from "../../../utils/cart-owner.util";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import { resolveVariantPrice } from "../../products-and-variants/services/resolve-variant-price.util";
import Store from "../../store/models/store.model";
import AppError from "../../../utils/app-error";
import {
  multiplyCurrency,
  roundCurrency,
  sumCurrency,
} from "../../../utils/money.util";
import { calculateDeliveryFee } from "./delivery-fee.service";
import {
  buildVariantSnapshot,
  idsEqual,
  toOrderObjectId,
} from "./order-shared.service";

interface GetOrderQuoteInput {
  userId: mongoose.Types.ObjectId | string;
  addressId: mongoose.Types.ObjectId | string;
}

/**
 * Read-only quote endpoint: previews exact itemsTotal, deliveryFee breakdown,
 * and grandTotal for the user's current cart and chosen address without
 * mutating cart, stock, or orders.
 */
export const getOrderQuote = async (input: GetOrderQuoteInput) => {
  const userId = toOrderObjectId(input.userId, "userId");
  const addressId = toOrderObjectId(input.addressId, "addressId");

  const address = await Address.findOne({ _id: addressId, userId } as any).lean();
  if (!address) {
    throw new AppError("Address not found", 404);
  }

  const cart = await Cart.findOne(buildOwnerQuery({ userId }) as any).lean();
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    throw new AppError("Cart is empty", 400);
  }

  const productIds = Array.from(
    new Set(cart.items.map((item: any) => String(item.productId))),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const storeIds = Array.from(
    new Set(cart.items.map((item: any) => String(item.storeId))),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const [products, stores] = await Promise.all([
    Product.find({
      _id: { $in: productIds },
      isActive: true,
    }).lean(),
    Store.find({
      _id: { $in: storeIds },
      isActive: true,
      deletedAt: null,
    } as any)
      .select("name floor")
      .lean(),
  ]);

  const productMap = new Map(
    products.map((product: any) => [String(product._id), product]),
  );
  const storeMap = new Map(
    stores.map((store: any) => [String(store._id), store]),
  );

  const requestedQtyByVariant = new Map<string, number>();
  const storesById = new Map<string, any>();

  for (const rawItem of cart.items as any[]) {
    const quantity = Number(rawItem.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new AppError("Cart contains an invalid quantity", 400);
    }

    const product = productMap.get(String(rawItem.productId));
    if (!product) {
      throw new AppError("One or more cart products are unavailable", 400);
    }

    if (!idsEqual(product.storeId, rawItem.storeId)) {
      throw new AppError("Cart item store mismatch", 400);
    }

    const variant = Array.isArray(product.variants)
      ? product.variants.find((entry: any) =>
          idsEqual(entry._id, rawItem.variantId),
        )
      : null;

    if (!variant) {
      throw new AppError("One or more cart variants are unavailable", 400);
    }

    const store = storeMap.get(String(rawItem.storeId));
    if (!store) {
      throw new AppError("One or more stores are unavailable", 400);
    }

    const variantKey = String(variant._id);
    const totalRequested = (requestedQtyByVariant.get(variantKey) ?? 0) + quantity;
    requestedQtyByVariant.set(variantKey, totalRequested);

    if (
      variant.trackInventory !== false &&
      Number(variant.stock ?? 0) < totalRequested
    ) {
      throw new AppError(`Insufficient stock for ${product.name}`, 409);
    }

    const unitPrice = roundCurrency(resolveVariantPrice(variant));
    const totalPrice = multiplyCurrency(unitPrice, quantity);
    const key = String(rawItem.storeId);

    if (!storesById.has(key)) {
      storesById.set(key, {
        storeId: String(store._id),
        storeName: store.name,
        ...(store.floor ? { storeFloor: store.floor } : {}),
        items: [],
        subtotal: 0,
      });
    }

    storesById.get(key).items.push({
      productId: String(product._id),
      variantId: String(variant._id),
      productName: product.name,
      variantSnapshot: buildVariantSnapshot(variant),
      quantity,
      unitPrice,
      totalPrice,
    });
  }

  const storeSummaries = Array.from(storesById.values()).map((storeSlice) => ({
    ...storeSlice,
    subtotal: sumCurrency(
      storeSlice.items.map((item: any) => item.totalPrice),
    ),
  }));

  const itemsTotal = sumCurrency(
    storeSummaries.map((storeSlice) => storeSlice.subtotal),
  );
  const deliveryFeeBreakdown = calculateDeliveryFee({
    city: address.city,
    storeCount: storeSummaries.length,
    itemsTotal,
  });
  const grandTotal = sumCurrency([
    itemsTotal,
    deliveryFeeBreakdown.deliveryFee,
  ]);

  return {
    address: {
      _id: address._id,
      street: address.street,
      city: address.city,
      distanceMark: address.distanceMark,
    },
    stores: storeSummaries,
    totals: {
      itemsTotal,
      deliveryFee: deliveryFeeBreakdown.deliveryFee,
      grandTotal,
    },
    deliveryFeeBreakdown,
  };
};
