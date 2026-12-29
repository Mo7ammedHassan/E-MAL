import mongoose, { ObjectId } from "mongoose";
import { Role } from "../../../auth/models/user.model";
import AppError from "../../../../utils/app-error";
import createSlugFromName from "../../../../utils/create-slug-from-name";
import Category from "../../../category/models/category.model";
import { Product } from "../../../products-and-variants/model/products-and-variants.model";
import { UpdateStoreProductInput } from "../validations/store-product.validation";
import { decorateProductPricing } from "./shared/decorate-product-pricing.util";
import { ensureStoreForOwner } from "./shared/ensure-store-for-owner.util";
import { normalizeVariant } from "./shared/normalize-variant.util";
import { normalizeVariantsForUpdate } from "./shared/normalize-variants-for-update.util";
import { toObjectId } from "../../../../utils/to-object-id.util";
import { invalidateProductCache } from "../../../../services/cache-invalidation.util";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

/**
 * Updates a store product with ownership/admin checks and variant/default validation.
 */
export const updateMyStoreProduct = async (
  storeId: string,
  productId: string,
  body: UpdateStoreProductInput,
  ownerId: ObjectId | string,
  userRole?: Role,
) => {
  const { sid } = await ensureStoreForOwner(storeId, ownerId, userRole);
  const pid = toObjectId(productId, "productId");
  const product = await Product.findOne({ _id: pid, storeId: sid } as any);

  if (!product) {
    throw new AppError("Product not found", 404);
  }

  if (body.name && body.name !== product.name) {
    const nextSlug = createSlugFromName(body.name);
    if (!nextSlug) {
      throw new AppError("Invalid product name for slug generation", 400);
    }
    const slugConflict = await Product.findOne({
      _id: { $ne: product._id },
      storeId: sid,
      slug: nextSlug,
    } as any)
      .select("_id")
      .lean();
    if (slugConflict) {
      throw new AppError("Product slug already exists in this store", 400);
    }
    product.name = body.name;
    product.slug = nextSlug;
  }

  if (body.categoryId !== undefined || body.categoryIds !== undefined) {
    const oldPrimaryStr = String(product.categoryId);
    const nextPrimaryCategoryId =
      body.categoryId !== undefined
        ? toObjectId(body.categoryId, "categoryId")
        : product.categoryId;

    const sourceSecondary =
      body.categoryIds !== undefined
        ? body.categoryIds.map((raw) => toObjectId(raw, "categoryIds"))
        : Array.isArray((product as any).categoryIds)
          ? (product as any).categoryIds.filter(
              (cid: any) =>
                body.categoryId === undefined || String(cid) !== oldPrimaryStr,
            )
          : [];

    const seenKeys = new Set<string>([String(nextPrimaryCategoryId)]);
    const uniqueCategoryIds: any[] = [nextPrimaryCategoryId];
    for (const cid of sourceSecondary) {
      const key = String(cid);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        uniqueCategoryIds.push(cid);
      }
    }

    if (uniqueCategoryIds.length > 5) {
      throw new AppError("A product can belong to at most 5 categories", 400);
    }

    const existingCount = await Category.countDocuments({
      _id: { $in: uniqueCategoryIds },
    } as any);
    if (existingCount !== uniqueCategoryIds.length) {
      throw new AppError("One or more categories not found", 404);
    }

    (product as any).categoryId = nextPrimaryCategoryId;
    (product as any).categoryIds = uniqueCategoryIds;
  }

  if (body.variants !== undefined) {
    const normalized = normalizeVariantsForUpdate(
      body.variants as any[],
      product.defaultVariantId,
      body.defaultVariantId,
      product.variants as any[],
    );

    const skuList = normalized.variants.map((variant: any) => variant.sku);
    const storeSkuConflict = await Product.findOne({
      _id: { $ne: product._id },
      storeId: sid,
      "variants.sku": { $in: skuList },
    } as any)
      .select("_id")
      .lean();
    if (storeSkuConflict) {
      throw new AppError("Variant sku already exists in this store", 409);
    }

    (product as any).variants = normalized.variants;
    (product as any).defaultVariantId = normalized.defaultVariantId;
  } else if (body.defaultVariantId !== undefined) {
    if (!OBJECT_ID_HEX_REGEX.test(body.defaultVariantId)) {
      throw new AppError("Invalid defaultVariantId", 400);
    }
    const exists = product.variants.some(
      (variant: any) => String(variant._id) === String(body.defaultVariantId),
    );
    if (!exists) {
      throw new AppError(
        "defaultVariantId must reference one of the variants",
        400,
      );
    }
    (product as any).defaultVariantId = new mongoose.Types.ObjectId(
      body.defaultVariantId,
    );
    product.variants.forEach((variant: any) => {
      variant.isDefault =
        String(variant._id) === String(product.defaultVariantId);
    });
  }

  if (body.addVariant !== undefined) {
    const normalizedVariant = normalizeVariant(body.addVariant);
    const skuKey = String(normalizedVariant.sku).toUpperCase();

    const duplicateInProduct = product.variants.some(
      (variant: any) => String(variant.sku).toUpperCase() === skuKey,
    );
    if (duplicateInProduct) {
      throw new AppError("Variant sku already exists in this product", 409);
    }

    const storeSkuConflict = await Product.findOne({
      _id: { $ne: product._id },
      storeId: sid,
      "variants.sku": normalizedVariant.sku,
    } as any)
      .select("_id")
      .lean();
    if (storeSkuConflict) {
      throw new AppError("Variant sku already exists in this store", 409);
    }

    product.variants.push(normalizedVariant as any);

    const shouldBeDefault =
      normalizedVariant.isDefault === true || !product.defaultVariantId;

    if (shouldBeDefault) {
      (product as any).defaultVariantId = normalizedVariant._id as any;
      product.variants.forEach((variant: any) => {
        variant.isDefault =
          String(variant._id) === String(product.defaultVariantId);
      });
    } else {
      normalizedVariant.isDefault = false;
    }
  }

  const updatableFields = [
    "description",
    "brand",
    "basePrice",
    "images",
    "tags",
    "isActive",
  ] as const;

  updatableFields.forEach((field) => {
    if (body[field] !== undefined) {
      (product as any)[field] = body[field];
    }
  });

  await product.save();
  await invalidateProductCache(sid);
  return decorateProductPricing((product as any).toObject());
};
