import mongoose from "mongoose";
import AppError from "../../../../../utils/app-error";
import { normalizeVariant } from "./normalize-variant.util";

/**
 * Normalizes product variants during update and resolves the default variant id.
 */
export const normalizeVariantsForUpdate = (
  variants: any[],
  currentDefaultVariantId: any,
  defaultVariantId?: string,
  existingVariants?: any[],
) => {
  if (variants.length === 0) {
    throw new AppError("Product must contain at least one variant", 400);
  }

  const existingById = new Map<string, any>(
    (existingVariants || []).map((v: any) => [String(v._id).toLowerCase(), v]),
  );

  const skuSet = new Set<string>();
  const seenIds = new Set<string>();
  const normalized = variants.map((variant) => {
    let existing: any;
    if (variant._id !== undefined) {
      const idStr = String(variant._id).toLowerCase();
      if (!existingById.has(idStr)) {
        throw new AppError("Variant _id does not belong to this product", 400);
      }
      if (seenIds.has(idStr)) {
        throw new AppError("Duplicate variant _id is not allowed", 400);
      }
      seenIds.add(idStr);
      existing = existingById.get(idStr);
    }
    const next = normalizeVariant(variant, true, existing);
    const skuKey = String(next.sku).toUpperCase();
    if (skuSet.has(skuKey)) {
      throw new AppError(`Duplicate variant sku: ${next.sku}`, 400);
    }
    skuSet.add(skuKey);
    return next;
  });

  let selectedDefault: any;
  if (defaultVariantId !== undefined) {
    const needle = String(defaultVariantId).trim();
    const needleUpper = needle.toUpperCase();
    selectedDefault = normalized.find(
      (variant) =>
        String(variant._id) === needle ||
        String(variant.sku).toUpperCase() === needleUpper,
    );
    if (!selectedDefault) {
      throw new AppError(
        "defaultVariantId must reference one of the variants",
        400,
      );
    }
  } else {
    selectedDefault =
      (currentDefaultVariantId &&
        normalized.find(
          (variant) =>
            String(variant._id) === String(currentDefaultVariantId),
        )) ||
      normalized.find((variant) => variant.isDefault) ||
      normalized[0];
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
