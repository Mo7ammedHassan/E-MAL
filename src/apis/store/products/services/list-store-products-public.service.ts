import { Product } from "../../../products-and-variants/model/products-and-variants.model";
import { escapeRegex } from "../../../../utils/escape-regex.util";
import { decorateProductPricing } from "./shared/decorate-product-pricing.util";
import { ensureStoreForPublic } from "./shared/ensure-store-for-public.util";
import { StoreProductsListQuery } from "./shared/store-products-query.type";
import { mapProductResponse } from "../../../../utils/response-mappers";
import cacheService from "../../../../services/cache.service";
import {
  CACHE_NS,
  stableCacheKey,
} from "../../../../services/cache-invalidation.util";

/**
 * Lists active products for public store page (customer view).
 */
export const listStoreProductsPublic = async (
  storeId: string,
  query: StoreProductsListQuery,
) => {
  const key = stableCacheKey({
    list: "storePublic",
    storeId,
    page: query.page,
    limit: query.limit,
    search: query.search || "",
  });

  return cacheService.getOrSet(CACHE_NS.PRODUCTS, key, 60, async () => {
    const sid = await ensureStoreForPublic(storeId);
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.max(1, Math.min(100, Number(query.limit || 24)));
    const skip = (page - 1) * limit;

    const filter: any = { storeId: sid, isActive: true };
    if (query.search) {
      const safeSearch = String(query.search).trim().slice(0, 100);
      if (safeSearch) {
        const regex = new RegExp(escapeRegex(safeSearch), "i");
        filter.$or = [{ name: regex }, { description: regex }];
      }
    }

    const [products, total] = await Promise.all([
      Product.find(filter)
        .select("-__v")
        .populate("categoryId", "name slug")
        .populate("categoryIds", "name slug")
        .populate("storeId", "name logo floor")
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    return {
      products: products
        .map((product: any) => decorateProductPricing(product))
        .map((product: any) => mapProductResponse(product)),
      total,
      page,
      limit,
    };
  });
};
