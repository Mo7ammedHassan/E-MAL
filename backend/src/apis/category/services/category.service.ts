import mongoose, { ObjectId } from "mongoose";
import Category from "../models/category.model";
import Store from "../../store/models/store.model";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import AppError from "../../../utils/app-error";
import createSlugFromName from "../../../utils/create-slug-from-name";
import { mapCategoryResponse } from "../../../utils/response-mappers";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import cacheService from "../../../services/cache.service";
import {
  CACHE_NS,
  invalidateCategoryCache,
  stableCacheKey,
} from "../../../services/cache-invalidation.util";
import {
  ICreateCategory,
  IUpdateCategory,
  IReplaceCategory,
} from "../types/category.types";

/**
 * Walks parentId chain starting from `candidateParentId` to detect whether
 * `targetCategoryId` is an ancestor (which would create a cycle).
 */
const assertNoCategoryCycle = async (
  targetCategoryId: string,
  candidateParentId: string,
  session?: mongoose.ClientSession,
) => {
  if (candidateParentId === targetCategoryId) {
    throw new AppError("Category cannot be its own parent", 400);
  }

  const visited = new Set<string>([targetCategoryId]);
  let cursor: string | null = candidateParentId;

  while (cursor) {
    if (visited.has(cursor)) {
      throw new AppError("Circular category hierarchy is not allowed", 400);
    }
    visited.add(cursor);

    const query = Category.findById(cursor).select("parentId").lean();
    if (session) {
      query.session(session);
    }
    const node: any = await query;
    if (!node) {
      break;
    }
    cursor = node.parentId ? String(node.parentId) : null;
  }
};

/**
 * Get all categories sorted alphabetically with bounded pagination
 */
export const getAllCategories = async (pagination?: PaginationInput) => {
  const { page, limit, skip } = resolvePagination(pagination);
  const key = stableCacheKey({ list: "all", page, limit });

  return cacheService.getOrSet(CACHE_NS.CATEGORIES, key, 300, async () => {
    const [categories, total] = await Promise.all([
      Category.find()
        .select("name slug parentId createdAt updatedAt")
        .collation({ locale: "en", strength: 2 })
        .populate("parentId", "name slug")
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Category.countDocuments(),
    ]);

    return {
      categories: categories.map((category) => mapCategoryResponse(category)),
      ...buildPaginationMeta(total, page, limit),
    };
  });
};

/**
 * Get category by ID
 */
export const getCategoryById = async (categoryId: ObjectId | string) => {
  const key = `id:${String(categoryId)}`;
  return cacheService.getOrSet(CACHE_NS.CATEGORIES, key, 300, async () => {
    const category = await Category.findById(categoryId)
      .select("name slug parentId createdAt updatedAt")
      .populate("parentId", "name slug")
      .lean();

    if (!category) {
      throw new AppError("Category not found", 404);
    }

    return mapCategoryResponse(category);
  });
};

/**
 * Create new category
 */
export const createNewCategory = async (data: ICreateCategory) => {
  const trimmedName = data.name.trim();
  const existingCategory = await Category.findOne({
    name: trimmedName,
  }).collation({ locale: "en", strength: 2 });

  if (existingCategory) {
    throw new AppError("Category with this name already exists", 409);
  }

  if (data.parentId) {
    const parentExists = await Category.findById(data.parentId);
    if (!parentExists) {
      throw new AppError("Parent category does not exist", 404);
    }
  }

  const slug = createSlugFromName(trimmedName);
  if (!slug) {
    throw new AppError("Invalid category name for slug generation", 400);
  }

  const existingSlug = await Category.findOne({ slug }).lean();
  if (existingSlug) {
    throw new AppError("Category with this slug already exists", 409);
  }

  const category = await Category.create({
    name: trimmedName,
    slug,
    ...(data.parentId && { parentId: data.parentId }),
    ...(data.commissionRate !== undefined && {
      commissionRate: data.commissionRate,
    }),
  });

  await invalidateCategoryCache();
  return category;
};

/**
 * Update category (rename / reparent with cycle guard)
 */
export const updateCategory = async (
  categoryId: ObjectId | string,
  data: IUpdateCategory,
) => {
  const category = await Category.findById(categoryId);

  if (!category) {
    throw new AppError("Category not found", 404);
  }

  if (data.name) {
    const trimmedName = data.name.trim();
    if (trimmedName !== category.name) {
      const existingCategory = await Category.findOne({
        name: trimmedName,
        _id: { $ne: category._id },
      } as any).collation({ locale: "en", strength: 2 });

      if (existingCategory) {
        throw new AppError("Category with this name already exists", 409);
      }

      const nextSlug = createSlugFromName(trimmedName);
      if (!nextSlug) {
        throw new AppError("Invalid category name for slug generation", 400);
      }

      const existingSlug = await Category.findOne({
        slug: nextSlug,
        _id: { $ne: category._id },
      } as any).lean();
      if (existingSlug) {
        throw new AppError("Category with this slug already exists", 409);
      }

      category.name = trimmedName;
      category.slug = nextSlug;
    }
  }

  if (data.parentId) {
    const parentExists = await Category.findById(data.parentId);
    if (!parentExists) {
      throw new AppError("Parent category does not exist", 404);
    }

    await assertNoCategoryCycle(String(categoryId), String(data.parentId));
    category.parentId = data.parentId;
  }

  if (data.commissionRate !== undefined) {
    category.commissionRate =
      data.commissionRate === null ? undefined : data.commissionRate;
  }

  await category.save();
  await invalidateCategoryCache();
  return category;
};

/**
 * Replace category atomically: migrate stores, products, and subcategories
 * to the replacement category, then delete the old category.
 */
export const replaceCategory = async (
  categoryId: ObjectId | string,
  replacementData: IReplaceCategory,
) => {
  const oldIdStr = String(categoryId);
  const newIdStr = String(replacementData.replacementCategoryId);

  if (oldIdStr === newIdStr) {
    throw new AppError("Cannot replace category with itself", 400);
  }

  const oldObjectId = new mongoose.Types.ObjectId(oldIdStr);
  const newObjectId = new mongoose.Types.ObjectId(newIdStr);

  let oldCategoryName = "";
  let newCategoryName = "";
  let migratedStores = 0;
  let migratedProducts = 0;
  let migratedSubcategories = 0;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Run all transactional reads/writes sequentially on the same ClientSession
      // (MongoDB Node driver v7 forbids concurrent operations on a single session).
      const oldCategory = await Category.findById(oldObjectId)
        .session(session)
        .lean();
      if (!oldCategory) {
        throw new AppError("Category to be replaced not found", 404);
      }

      const newCategory = await Category.findById(newObjectId)
        .session(session)
        .lean();
      if (!newCategory) {
        throw new AppError("Replacement category not found", 404);
      }

      // Reject replacing a category with one of its descendants (would create an orphan cycle).
      await assertNoCategoryCycle(oldIdStr, newIdStr, session);

      // Reset outer accumulators in case MongoDB retries the transaction.
      oldCategoryName = "";
      newCategoryName = "";
      migratedStores = 0;
      migratedProducts = 0;
      migratedSubcategories = 0;

      // Note: Store.updateMany intentionally bypasses pre(/^find/) so soft-deleted stores migrate cleanly.
      const storesRes = await Store.updateMany(
        { categoryId: oldObjectId } as any,
        { $set: { categoryId: newObjectId } },
        { session },
      );

      // Count distinct affected products (primary OR secondary) before mutating.
      const affectedProductCount = await Product.countDocuments(
        {
          $or: [{ categoryId: oldObjectId }, { categoryIds: oldObjectId }],
        } as any,
        { session },
      );

      // Update primary categoryId and ensure newObjectId is added to categoryIds.
      await Product.updateMany(
        { categoryId: oldObjectId } as any,
        {
          $set: { categoryId: newObjectId },
          $addToSet: { categoryIds: newObjectId },
        },
        { session },
      );
      // Add newObjectId to any product referencing oldObjectId in categoryIds.
      await Product.updateMany(
        { categoryIds: oldObjectId } as any,
        { $addToSet: { categoryIds: newObjectId } },
        { session },
      );
      // Remove oldObjectId from categoryIds.
      await Product.updateMany(
        { categoryIds: oldObjectId } as any,
        { $pull: { categoryIds: oldObjectId } },
        { session },
      );

      const childrenRes = await Category.updateMany(
        { parentId: oldObjectId } as any,
        { $set: { parentId: newObjectId } },
        { session },
      );

      const deleted = await Category.findByIdAndDelete(oldObjectId, { session });
      if (!deleted) {
        throw new AppError("Category to be replaced not found", 404);
      }

      oldCategoryName = oldCategory.name;
      newCategoryName = newCategory.name;
      migratedStores = storesRes.modifiedCount;
      migratedProducts = affectedProductCount;
      migratedSubcategories = childrenRes.modifiedCount;
    });
  } finally {
    await session.endSession();
  }

  await invalidateCategoryCache();

  return {
    oldCategoryId: oldIdStr,
    newCategoryId: newIdStr,
    oldCategoryName,
    newCategoryName,
    migratedStores,
    migratedProducts,
    migratedSubcategories,
  };
};

/**
 * Check if category is being used by products, stores, or subcategories.
 */
export const checkCategoryUsage = async (categoryId: ObjectId | string) => {
  const [productCount, storeCount, childCategoryCount] = await Promise.all([
    Product.countDocuments({
      $or: [{ categoryId }, { categoryIds: categoryId }],
    } as any),
    Store.countDocuments({ categoryId } as any),
    Category.countDocuments({ parentId: categoryId } as any),
  ]);

  return {
    productCount,
    storeCount,
    childCategoryCount,
    isInUse: productCount > 0 || storeCount > 0 || childCategoryCount > 0,
  };
};

/**
 * Delete category (only if not in use by products, stores, or subcategories).
 */
export const deleteCategory = async (categoryId: ObjectId | string) => {
  const category = await Category.findById(categoryId);

  if (!category) {
    throw new AppError("Category not found", 404);
  }

  const usage = await checkCategoryUsage(categoryId);

  if (usage.isInUse) {
    throw new AppError(
      `Cannot delete category. It is currently used in ${usage.productCount} product(s), ${usage.storeCount} store(s), and ${usage.childCategoryCount} subcategor(ies). Please replace or rename it instead.`,
      400,
    );
  }

  await Category.findByIdAndDelete(categoryId);
  await invalidateCategoryCache();
  return { message: "Category deleted successfully" };
};
