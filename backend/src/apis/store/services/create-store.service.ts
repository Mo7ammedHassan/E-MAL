import AppError from "../../../utils/app-error";
import User, { Role } from "../../auth/models/user.model";
import Category, { ICategory } from "../../category/models/category.model";
import Store from "../models/store.model";
import { ICreateStore } from "../types/create-store.types";
import { createNewCategory } from "../../category/services/category.service";
import { getOrCreateStoreWallet } from "../../wallet/services/ledger.service";
import {
  invalidateAuthUserCache,
  invalidateStoreCache,
} from "../../../services/cache-invalidation.util";

const createNewStore = async (data: ICreateStore) => {
  const email = data.email;
  const user = await User.findOne({ email });

  if (!user) {
    throw new AppError("User not found", 404);
  }
  if (user.isActive !== true || user.deletedAt != null) {
    throw new AppError(
      "Cannot assign store to an inactive or deleted user",
      400,
    );
  }

  const ownerId = user._id;

  const trimmedName = data.name.trim();
  const existingStore = await Store.findOne({
    name: trimmedName,
    deletedAt: { $type: "null" },
  } as any).collation({
    locale: "en",
    strength: 2,
  });

  if (existingStore) {
    throw new AppError("Store with this name already exists", 400);
  }

  if (data.categoryId && data.categoryName) {
    throw new AppError(
      "Please provide either category id or category name",
      400,
    );
  }

  let category: ICategory | null = null;
  if (data.categoryId) {
    category = await Category.findById(data.categoryId);

    if (!category) {
      throw new AppError("Category not found", 400);
    }
  }

  if (data.categoryName) {
    const trimmedCategoryName = data.categoryName.trim();
    category = await Category.findOne({ name: trimmedCategoryName }).collation({
      locale: "en",
      strength: 2,
    });

    if (!category) {
      category = (await createNewCategory({
        name: trimmedCategoryName,
      })) as unknown as ICategory;
    }

    data.categoryId = category._id;
  }

  const store = await Store.create({
    name: trimmedName,
    ownerId,
    ...(data.logo && { logo: data.logo }),
    categoryId: data.categoryId,
    ...(data.openingTime && { openingTime: data.openingTime }),
    ...(data.closingTime && { closingTime: data.closingTime }),
    ...(data.authorizedBrand && { authorizedBrand: data.authorizedBrand }),
    ...(data.floor && { floor: data.floor.trim() }),
    ...(data.commissionRate !== undefined && {
      commissionRate: data.commissionRate,
    }),
  });

  // Pre-create store wallet so concurrent first online payments skip upsert races.
  await getOrCreateStoreWallet(store._id as any);

  // Promote regular users to OWNER without demoting ADMIN/ACCOUNTING/FULFILLMENT.
  if (user.role === Role.USER) {
    user.role = Role.OWNER;
    await user.save();
    await invalidateAuthUserCache(user._id);
  }

  await invalidateStoreCache(store._id);

  return {
    storeName: store.name,
    storeId: store._id,
    storeLogo: store.logo,
    storeFloor: store.floor,
    ...(store.commissionRate !== undefined && {
      commissionRate: store.commissionRate,
    }),
    storeCategory: category!.name,
    storeOpeningTime: store.openingTime,
    storeClosingTime: store.closingTime,
    user: {
      name: user.name,
      email: user.email,
    },
  };
};

export default createNewStore;
