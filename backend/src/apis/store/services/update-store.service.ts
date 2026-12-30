import { ObjectId } from "mongoose";
import Store from "../models/store.model";
import AppError from "../../../utils/app-error";
import { IStoreResponse, IUpdateStoreRequest } from "../types/store.types";
import Category from "../../category/models/category.model";
import { Role } from "../../auth/models/user.model";
import { ensureStoreForOwner } from "../products/services/shared/ensure-store-for-owner.util";
import { mapStoreResponse } from "../../../utils/response-mappers";
import { invalidateStoreCache } from "../../../services/cache-invalidation.util";

/**
 * Update store settings (owner or admin; isActive restricted to admin).
 */
export const updateMyStore = async (
  storeId: string,
  ownerId: ObjectId | string,
  updateData: IUpdateStoreRequest,
  userRole?: Role,
): Promise<IStoreResponse> => {
  const { store } = await ensureStoreForOwner(storeId, ownerId, userRole);

  if (updateData.isActive !== undefined && userRole !== Role.ADMIN) {
    throw new AppError("Only admin can change store active status", 403);
  }

  if (updateData.commissionRate !== undefined && userRole !== Role.ADMIN) {
    throw new AppError("Only admin can change store commission rate", 403);
  }

  if (updateData.categoryId) {
    const categoryExists = await Category.findById(updateData.categoryId);
    if (!categoryExists) {
      throw new AppError("Category not found", 404);
    }
    store.categoryId = updateData.categoryId;
  }

  if (updateData.name) {
    const trimmedName = updateData.name.trim();
    const existingStore = await Store.findOne({
      name: trimmedName,
      deletedAt: { $type: "null" },
      _id: { $ne: store._id },
    } as any).collation({ locale: "en", strength: 2 });
    if (existingStore) {
      throw new AppError("Store name already exists", 400);
    }
    store.name = trimmedName;
  }

  if (updateData.logo !== undefined) {
    store.logo = updateData.logo;
  }

  if (updateData.openingTime !== undefined) {
    store.openingTime = updateData.openingTime;
  }

  if (updateData.closingTime !== undefined) {
    store.closingTime = updateData.closingTime;
  }

  if (updateData.authorizedBrand !== undefined) {
    store.authorizedBrand = updateData.authorizedBrand;
  }

  if (updateData.floor !== undefined) {
    store.floor = updateData.floor.trim();
  }

  if (updateData.isActive !== undefined) {
    store.isActive = updateData.isActive;
  }

  if (updateData.commissionRate !== undefined) {
    store.commissionRate =
      updateData.commissionRate === null
        ? undefined
        : updateData.commissionRate;
  }

  const savedStore = await (store as any).save();
  await invalidateStoreCache(savedStore._id);
  await (savedStore as any).populate([
    { path: "categoryId", select: "name slug" },
    { path: "ownerId", select: "name email" },
  ]);
  return mapStoreResponse((savedStore as any).toObject(), {
    includeOwner: true,
    includeCommission: true,
  }) as IStoreResponse;
};
