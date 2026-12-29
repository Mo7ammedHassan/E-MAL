import Store from "../models/store.model";
import Category from "../../category/models/category.model";
import AppError from "../../../utils/app-error";
import { IStoreResponse } from "../types/store.types";
import mongoose from "mongoose";
import { mapStoreResponse } from "../../../utils/response-mappers";
import { toObjectId } from "../../../utils/to-object-id.util";

/**
 * Get active stores by category (public)
 */
export const getStoresByCategory = async (
  categoryId: string | mongoose.Types.ObjectId,
): Promise<IStoreResponse[]> => {
  const objectId = toObjectId(String(categoryId), "categoryId");

  const [category, stores] = await Promise.all([
    Category.findById(objectId).lean(),
    Store.find({
      categoryId: objectId as any,
      isActive: true,
      deletedAt: null,
    })
      .sort({ name: 1 })
      .lean(),
  ]);

  if (!category) {
    throw new AppError("Category not found", 404);
  }

  return stores.map((store) =>
    mapStoreResponse({ ...store, categoryId: category }),
  ) as IStoreResponse[];
};
