import mongoose, { ObjectId } from "mongoose";
import AppError from "./app-error";
import { toObjectId } from "./to-object-id.util";
import { Product } from "../apis/products-and-variants/model/products-and-variants.model";
import Store from "../apis/store/models/store.model";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

/**
 * Looks up a variant belonging to an active product AND an active, non-deleted store.
 */
export const findActiveVariant = async (variantId: ObjectId | string) => {
  const vid = toObjectId(String(variantId), "variantId");

  const product = await Product.findOne(
    { "variants._id": vid, isActive: true } as any,
    { variants: { $elemMatch: { _id: vid } }, storeId: 1 },
  ).lean();

  if (!product || !product.variants || product.variants.length === 0) {
    throw new AppError("Variant not found", 404);
  }

  const activeStore = await Store.exists({
    _id: product.storeId,
    isActive: true,
    deletedAt: null,
  } as any);

  if (!activeStore) {
    throw new AppError("Variant not found", 404);
  }

  const variant: any = product.variants[0];
  return { productId: product._id, variant, storeId: product.storeId, vid };
};

/**
 * Loads pricing rows keyed by variantId string ONLY for variants whose
 * parent product is active AND whose parent store is active and non-deleted.
 */
export const loadActiveVariantPricingMap = async (
  rawVariantIds: unknown[],
): Promise<Map<string, any>> => {
  const variantIds = Array.from(
    new Set<string>(
      rawVariantIds
        .map((id) => (id ? String(id) : ""))
        .filter((id) => OBJECT_ID_HEX_REGEX.test(id)),
    ),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const pricingByVariantId = new Map<string, any>();
  if (variantIds.length === 0) {
    return pricingByVariantId;
  }

  const rows: any[] = await Product.aggregate([
    { $match: { isActive: true, "variants._id": { $in: variantIds } } },
    { $unwind: "$variants" },
    { $match: { "variants._id": { $in: variantIds } } },
    {
      $project: {
        _id: 0,
        productId: "$_id",
        storeId: 1,
        variantId: "$variants._id",
        price: "$variants.price",
        salePrice: "$variants.salePrice",
        saleStartAt: "$variants.saleStartAt",
        saleEndAt: "$variants.saleEndAt",
        stock: "$variants.stock",
        trackInventory: "$variants.trackInventory",
      },
    },
  ]);

  if (rows.length === 0) {
    return pricingByVariantId;
  }

  const candidateStoreIds = Array.from(
    new Set(rows.map((row) => String(row.storeId)).filter(Boolean)),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const activeStores = candidateStoreIds.length
    ? await Store.find({
        _id: { $in: candidateStoreIds },
        isActive: true,
        deletedAt: null,
      } as any)
        .select("_id")
        .lean()
    : [];

  const activeStoreIdSet = new Set(
    activeStores.map((store: any) => String(store._id)),
  );

  for (const row of rows) {
    if (activeStoreIdSet.has(String(row.storeId))) {
      pricingByVariantId.set(String(row.variantId), row);
    }
  }

  return pricingByVariantId;
};
