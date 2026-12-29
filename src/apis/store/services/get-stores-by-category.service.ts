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

/**
 * Get active stores by category (public) with bounded pagination
 */
export const getStoresByCategory = async (
  categoryId: string | mongoose.Types.ObjectId,
  pagination?: PaginationInput,
): Promise<PaginatedStoresResponse> => {
  const objectId = toObjectId(String(categoryId), "categoryId");
  const { page, limit, skip } = resolvePagination(pagination);
  const filter = {
    categoryId: objectId as any,
    isActive: true,
    deletedAt: null,
  };

  const [category, stores, total] = await Promise.all([
    Category.findById(objectId).lean(),
    Store.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    Store.countDocuments(filter),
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
};
