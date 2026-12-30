import Store from "../models/store.model";
import Category from "../../category/models/category.model";
import AppError from "../../../utils/app-error";
import mongoose from "mongoose";
import { IStoreResponse } from "../types/store.types";
import { mapStoreResponse } from "../../../utils/response-mappers";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import { PaginatedStoresResponse } from "./get-all-stores.service";
import cacheService from "../../../services/cache.service";
import { CACHE_NS, stableCacheKey } from "../../../services/cache-invalidation.util";

/**
 * Get active stores by category (public) with bounded pagination
 */
export const getStoresByCategory = async (
  categoryId: string | mongoose.Types.ObjectId,
  pagination?: PaginationInput,
  floor?: string,
): Promise<PaginatedStoresResponse> => {
  const objectId = toObjectId(String(categoryId), "categoryId");
  const { page, limit, skip } = resolvePagination(pagination);
  const key = stableCacheKey({
    list: "byCategory",
    categoryId: String(objectId),
    page,
    limit,
    floor: floor || "",
  });

  return cacheService.getOrSet(CACHE_NS.STORES, key, 120, async () => {
    const filter: Record<string, unknown> = {
      categoryId: objectId as any,
      isActive: true,
      deletedAt: null,
    };
    if (floor) {
      filter.floor = floor;
    }

    const [category, stores, total] = await Promise.all([
      Category.findById(objectId).select("name slug").lean(),
      Store.find(filter as any)
        .select("-__v -deletedAt")
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Store.countDocuments(filter as any),
    ]);

    if (!category) {
      throw new AppError("Category not found", 404);
    }

    return {
      stores: stores.map((store) =>
        mapStoreResponse({ ...store, categoryId: category }),
      ) as IStoreResponse[],
      ...buildPaginationMeta(total, page, limit),
    };
  });
};
