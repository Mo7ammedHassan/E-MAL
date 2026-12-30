import mongoose from "mongoose";
import AppError from "../../../../../utils/app-error";
import { CreateStoreProductInput } from "../../validations/store-product.validation";
import { normalizeVariant } from "./normalize-variant.util";

/**
 * Normalizes product variants during creation and resolves the default variant id.
 * Since variant `_id`s are generated server-side on create, `defaultVariantId`
 * may match either a variant `_id` or a variant `sku` (case-insensitive).
 */
export const normalizeVariantsForCreate = (
  variants: CreateStoreProductInput["variants"],
  defaultVariantId?: string,
) => {
  const skuSet = new Set<string>();
  const normalized = variants.map((variant) => {
    const next = normalizeVariant(variant);
    const skuKey = String(next.sku).toUpperCase();
    if (skuSet.has(skuKey)) {
      throw new AppError(`Duplicate variant sku: ${next.sku}`, 400);
    }
    skuSet.add(skuKey);
    return next;
  });

  let selectedDefault: any;
  if (defaultVariantId) {
    const needle = String(defaultVariantId).trim();
    const needleUpper = needle.toUpperCase();
    selectedDefault = normalized.find(
      (variant) =>
        String(variant._id) === needle ||
        String(variant.sku).toUpperCase() === needleUpper,
    );
    if (!selectedDefault) {
      throw new AppError(
        "defaultVariantId must reference one of the variants (by _id or sku)",
        400,
      );
    }
  } else {
    selectedDefault =
      normalized.find((variant) => variant.isDefault) || normalized[0];
  }

  const selectedDefaultId = new mongoose.Types.ObjectId(
    String(selectedDefault._id),
  );

  normalized.forEach((variant) => {
    variant.isDefault = String(variant._id) === String(selectedDefaultId);
  });

  return {
    variants: normalized,
    defaultVariantId: selectedDefaultId,
  };
};
