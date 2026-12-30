import { mapStoreResponse } from "../../../utils/response-mappers";
import Store from "../models/store.model";
import { IStoreResponse } from "../types/store.types";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import cacheService from "../../../services/cache.service";
import { CACHE_NS } from "../../../services/cache-invalidation.util";

const getStoreById = async (storeId: string): Promise<IStoreResponse> => {
  const sid = toObjectId(storeId, "storeId");
  const key = `id:${String(sid)}`;

  return cacheService.getOrSet(CACHE_NS.STORES, key, 120, async () => {
    const store = await Store.findOne({
      _id: sid,
      isActive: true,
      deletedAt: null,
    } as any)
      .select("-__v -deletedAt")
      .populate("categoryId", "name slug")
      .lean();

    if (!store) {
      throw new AppError("Store not found", 404);
    }

    return mapStoreResponse(store) as IStoreResponse;
  });
};

export default getStoreById;
