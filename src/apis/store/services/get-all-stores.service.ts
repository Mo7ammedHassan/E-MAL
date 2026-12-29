import Store from "../models/store.model";
import { IStoreResponse } from "../types/store.types";
import { mapStoreResponse } from "../../../utils/response-mappers";

/**
 * Get all active stores (for users)
 */
export const getAllActiveStores = async (): Promise<IStoreResponse[]> => {
  const stores = await Store.find({ isActive: true, deletedAt: null })
    .populate("categoryId", "name slug")
    .sort({ name: 1 })
    .lean();
  return stores.map((store) => mapStoreResponse(store)) as IStoreResponse[];
};

/**
 * Get all stores with optional isActive filter (for admin)
 */
export const getAllStoresAdmin = async (
  filterByActive?: boolean,
): Promise<IStoreResponse[]> => {
  const query: Record<string, unknown> = { deletedAt: null };

  if (filterByActive === true) {
    query.isActive = true;
  } else if (filterByActive === false) {
    query.isActive = false;
  }

  const stores = await Store.find(query as any)
    .populate("categoryId", "name slug")
    .populate("ownerId", "name email")
    .sort({ name: 1 })
    .lean();
  return stores.map((store) =>
    mapStoreResponse(store, { includeOwner: true }),
  ) as IStoreResponse[];
};
