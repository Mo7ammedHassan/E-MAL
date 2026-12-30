import AppError from "../../../../utils/app-error";
import { Product } from "../../../products-and-variants/model/products-and-variants.model";
import { decorateProductPricing } from "./shared/decorate-product-pricing.util";
import { ensureStoreForPublic } from "./shared/ensure-store-for-public.util";
import { toObjectId } from "../../../../utils/to-object-id.util";
import { mapProductResponse } from "../../../../utils/response-mappers";
import cacheService from "../../../../services/cache.service";
import { CACHE_NS } from "../../../../services/cache-invalidation.util";

/**
 * Returns one active product from a public store page.
 */
export const getStoreProductPublic = async (
  storeId: string,
  productId: string,
) => {
  const key = `storePublic:${storeId}:${productId}`;
  return cacheService.getOrSet(CACHE_NS.PRODUCTS, key, 60, async () => {
    const sid = await ensureStoreForPublic(storeId);
    const pid = toObjectId(productId, "productId");

    const product = await Product.findOne({
      _id: pid,
      storeId: sid,
      isActive: true,
    } as any)
      .select("-__v")
      .populate("categoryId", "name slug")
      .populate("categoryIds", "name slug")
      .populate("storeId", "name logo floor")
      .lean();

    if (!product) {
      throw new AppError("Product not found", 404);
    }

    return mapProductResponse(decorateProductPricing(product));
  });
};
