import { ObjectId } from "mongoose";
import { Role } from "../../../auth/models/user.model";
import AppError from "../../../../utils/app-error";
import createSlugFromName from "../../../../utils/create-slug-from-name";
import Category from "../../../category/models/category.model";
import { Product } from "../../../products-and-variants/model/products-and-variants.model";
import { CreateStoreProductInput } from "../validations/store-product.validation";
import { decorateProductPricing } from "./shared/decorate-product-pricing.util";
import { ensureStoreForOwner } from "./shared/ensure-store-for-owner.util";
import { normalizeVariantsForCreate } from "./shared/normalize-variants-for-create.util";
import { toObjectId } from "../../../../utils/to-object-id.util";
import { invalidateProductCache } from "../../../../services/cache-invalidation.util";

/**
 * Creates a product inside an owned store (or admin scope) using storeId from request params.
 */
export const createStoreProduct = async (
  storeId: string,
  body: CreateStoreProductInput,
  ownerId: ObjectId | string,
  userRole?: Role,
) => {
  const { sid } = await ensureStoreForOwner(storeId, ownerId, userRole);

  const categoryId = toObjectId(body.categoryId, "categoryId");
  const seenCategoryKeys = new Set<string>([String(categoryId)]);
  const uniqueCategoryIds: any[] = [categoryId];
  if (Array.isArray(body.categoryIds)) {
    for (const rawCid of body.categoryIds) {
      const cid = toObjectId(rawCid, "categoryIds");
      const key = String(cid);
      if (!seenCategoryKeys.has(key)) {
        seenCategoryKeys.add(key);
        uniqueCategoryIds.push(cid);
      }
    }
  }
  if (uniqueCategoryIds.length > 5) {
    throw new AppError("A product can belong to at most 5 categories", 400);
  }
  const existingCategoryCount = await Category.countDocuments({
    _id: { $in: uniqueCategoryIds },
  } as any);
  if (existingCategoryCount !== uniqueCategoryIds.length) {
    throw new AppError("One or more categories not found", 404);
  }

  const slug = createSlugFromName(body.slug || body.name);
  if (!slug) {
    throw new AppError("Invalid product slug", 400);
  }

  const slugExists = await Product.findOne({ slug, storeId: sid } as any)
    .select("_id")
    .lean();
  if (slugExists) {
    throw new AppError("Slug already exists in this store", 400);
  }

  const normalized = normalizeVariantsForCreate(
    body.variants,
    body.defaultVariantId,
  );
  const skuList = normalized.variants.map((variant: any) => variant.sku);
  const skuConflict = await Product.findOne({
    storeId: sid,
    "variants.sku": { $in: skuList },
  } as any)
    .select("_id")
    .lean();
  if (skuConflict) {
    throw new AppError("Variant sku already exists in this store", 409);
  }

  const product: any = await Product.create({
    ...body,
    slug,
    storeId: sid,
    categoryId,
    categoryIds: uniqueCategoryIds,
    variants: normalized.variants,
    defaultVariantId: normalized.defaultVariantId,
    isActive: true,
  } as any);

  await invalidateProductCache(sid);
  return decorateProductPricing(product.toObject());
};
