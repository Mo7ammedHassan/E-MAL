import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import {
  isVariantSaleActive,
  resolveVariantPrice,
} from "../../products-and-variants/services/resolve-variant-price.util";
import { mapWishListResponse } from "../../../utils/response-mappers";
import { toObjectId } from "../../../utils/to-object-id.util";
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
    if (!row || !item?.productId || !item?.storeId) {
      item.unitPrice = null;
      item.originalPrice = null;
      item.isSaleActive = false;
      item.isAvailable = false;
      continue;
    }

    const saleActive = isVariantSaleActive(row, at);
    item.unitPrice = resolveVariantPrice(row, at);
    item.originalPrice = Number(row.price);
    item.isSaleActive = saleActive;
    item.isAvailable = true;
  }

  return list;
};

export const getUserWishList = async (userId: ObjectId | string) => {
  const uid = toObjectId(String(userId), "userId");

  let list = await WishList.findOne({ userId: uid } as any)
    .populate("userId", "name email")
    .populate("items.productId", "name slug images")
    .populate("items.storeId", "name logo")
    .lean();

  if (!list) {
    const created = await WishList.create({ userId: uid, items: [] } as any);
    list = await WishList.findById(created._id)
      .populate("userId", "name email")
      .populate("items.productId", "name slug images")
      .populate("items.storeId", "name logo")
      .lean();
  }

  await attachWishListPricing(list);
  return mapWishListResponse(list, { includeUser: true });
};
