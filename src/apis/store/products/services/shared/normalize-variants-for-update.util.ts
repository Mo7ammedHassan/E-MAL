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
) => {
  if (variants.length === 0) {
    throw new AppError("Product must contain at least one variant", 400);
  }

  const skuSet = new Set<string>();
  const normalized = variants.map((variant) => {
    const next = normalizeVariant(variant, true);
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
