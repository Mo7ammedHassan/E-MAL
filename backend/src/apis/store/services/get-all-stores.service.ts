import Store from "../models/store.model";
import { IStoreResponse } from "../types/store.types";
import { mapStoreResponse } from "../../../utils/response-mappers";
import {
  buildPaginationMeta,
  PaginationInput,
  PaginationMeta,
  resolvePagination,
} from "../../../utils/pagination.util";
import cacheService from "../../../services/cache.service";
import { CACHE_NS, stableCacheKey } from "../../../services/cache-invalidation.util";

export interface PaginatedStoresResponse extends PaginationMeta {
  stores: IStoreResponse[];
}

/**
 * Get all active stores (for users) with bounded pagination
 */
export const getAllActiveStores = async (
  pagination?: PaginationInput,
  floor?: string,
): Promise<PaginatedStoresResponse> => {
  const { page, limit, skip } = resolvePagination(pagination);
  const key = stableCacheKey({ list: "active", page, limit, floor: floor || "" });

  return cacheService.getOrSet(CACHE_NS.STORES, key, 120, async () => {
    const filter: Record<string, unknown> = { isActive: true, deletedAt: null };
    if (floor) {
      filter.floor = floor;
    }

    const [stores, total] = await Promise.all([
      Store.find(filter as any)
        .select("-__v -deletedAt")
        .populate("categoryId", "name slug")
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Store.countDocuments(filter as any),
    ]);

    return {
      stores: stores.map((store) => mapStoreResponse(store)) as IStoreResponse[],
      ...buildPaginationMeta(total, page, limit),
    };
  });
};

/**
 * Get all stores with optional isActive filter (for admin) with bounded pagination
 */
export const getAllStoresAdmin = async (
  filterByActive?: boolean,
  pagination?: PaginationInput,
  floor?: string,
): Promise<PaginatedStoresResponse> => {
  const { page, limit, skip } = resolvePagination(pagination);
  const query: Record<string, unknown> = { deletedAt: null };

  if (filterByActive === true) {
    query.isActive = true;
  } else if (filterByActive === false) {
    query.isActive = false;
  }

  if (floor) {
    query.floor = floor;
  }

  const [stores, total] = await Promise.all([
    Store.find(query as any)
      .select("-__v -deletedAt")
      .populate("categoryId", "name slug")
      .populate("ownerId", "name email")
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Store.countDocuments(query as any),
  ]);

  return {
    stores: stores.map((store) =>
      mapStoreResponse(store, { includeOwner: true, includeCommission: true }),
    ) as IStoreResponse[],
    ...buildPaginationMeta(total, page, limit),
  };
};
