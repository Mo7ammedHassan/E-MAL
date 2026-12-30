import { ObjectId } from "mongoose";
import { Role } from "../../../auth/models/user.model";
import AppError from "../../../../utils/app-error";
import { Product } from "../../../products-and-variants/model/products-and-variants.model";
import { decorateProductPricing } from "./shared/decorate-product-pricing.util";
import { ensureStoreForOwnerLean } from "./shared/ensure-store-for-owner.util";
import { toObjectId } from "../../../../utils/to-object-id.util";
import { mapProductResponse } from "../../../../utils/response-mappers";

/**
 * Returns a single product for owner/admin view inside a specific store.
 */
export const getMyStoreProduct = async (
  storeId: string,
  productId: string,
  ownerId: ObjectId | string,
  userRole?: Role,
) => {
  const { sid } = await ensureStoreForOwnerLean(storeId, ownerId, userRole);
  const pid = toObjectId(productId, "productId");

  const product = await Product.findOne({ _id: pid, storeId: sid } as any)
    .select("-__v")
    .populate("categoryId", "name slug")
    .populate("categoryIds", "name slug")
    .populate("storeId", "name logo floor")
    .lean();
  if (!product) {
    throw new AppError("Product not found", 404);
  }

  return mapProductResponse(decorateProductPricing(product));
};
