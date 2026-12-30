import WishList from "../models/wish-list.model";
import {
  isVariantSaleActive,
  resolveVariantPrice,
} from "../../products-and-variants/services/resolve-variant-price.util";
import { mapWishListResponse } from "../../../utils/response-mappers";
import {
  buildOwnerFilter,
  buildOwnerQuery,
  OwnerInput,
} from "../../../utils/cart-owner.util";
import { loadActiveVariantPricingMap } from "../../../utils/find-active-variant.util";

const attachWishListPricing = async (list: any, at: Date = new Date()) => {
  if (!list || !Array.isArray(list.items) || list.items.length === 0) {
    return list;
  }

  const pricingByVariantId = await loadActiveVariantPricingMap(
    list.items.map((item: any) => item?.variantId),
  );

  for (const item of list.items) {
    const row = pricingByVariantId.get(String(item?.variantId));
    const itemProductId = item?.productId?._id ?? item?.productId;
    const itemStoreId = item?.storeId?._id ?? item?.storeId;
    if (
      !row ||
      !itemProductId ||
      !itemStoreId ||
      String(row.productId) !== String(itemProductId) ||
      String(row.storeId) !== String(itemStoreId)
    ) {
      item.unitPrice = null;
      item.originalPrice = null;
      item.isSaleActive = false;
      item.isAvailable = false;
      item.stock = null;
      item.trackInventory = null;
      item.inStock = false;
      continue;
    }

    const saleActive = isVariantSaleActive(row, at);
    const trackInventory = row.trackInventory !== false;
    const availableStock = Number(row.stock ?? 0);

    item.unitPrice = resolveVariantPrice(row, at);
    item.originalPrice = Number(row.price);
    item.isSaleActive = saleActive;
    item.isAvailable = true;
    item.trackInventory = trackInventory;
    item.stock = trackInventory ? availableStock : null;
    item.inStock = !trackInventory || availableStock > 0;
  }

  return list;
};

export const getUserWishList = async (owner: OwnerInput) => {
  const queryFilter = buildOwnerQuery(owner);
  const insertFields = buildOwnerFilter(owner);

  let list = await WishList.findOne(queryFilter as any)
    .select("-__v")
    .populate("userId", "name email")
    .populate("items.productId", "name slug images")
    .populate("items.storeId", "name logo floor")
    .lean();

  if (!list) {
    try {
      list = await WishList.findOneAndUpdate(
        queryFilter as any,
        { $setOnInsert: { ...insertFields, items: [] } },
        { upsert: true, returnDocument: "after" },
      )
        .select("-__v")
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      list = await WishList.findOne(queryFilter as any)
        .select("-__v")
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    }
  }

  await attachWishListPricing(list);
  return mapWishListResponse(list, { includeUser: "userId" in insertFields });
};
