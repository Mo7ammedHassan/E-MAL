import mongoose from "mongoose";
import AppError from "../../../../../utils/app-error";
import { validateSaleWindow } from "./validate-sale-window.util";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

/**
 * Normalizes a variant payload into the shape expected by Product document.
 * SKUs are uppercased so uniqueness checks stay consistent and case-insensitive.
 * When `existingVariant` is supplied (during updates), omitted `stock` /
 * `trackInventory` fields are preserved instead of reset to defaults.
 */
export const normalizeVariant = (
  variant: any,
  keepId = false,
  existingVariant?: any,
) => {
  const sku = String(variant.sku || "").trim().toUpperCase();
  if (!sku) {
    throw new AppError("Variant sku is required", 400);
  }

  validateSaleWindow(variant);

  let stock: number;
  if (variant.stock !== undefined) {
    if (!Number.isInteger(variant.stock) || variant.stock < 0) {
      throw new AppError("Variant stock must be a non-negative integer", 400);
    }
    stock = variant.stock;
  } else {
    stock = Number(existingVariant?.stock ?? 0);
  }

  const trackInventory =
    variant.trackInventory !== undefined
      ? Boolean(variant.trackInventory)
      : existingVariant?.trackInventory !== undefined
        ? Boolean(existingVariant.trackInventory)
        : true;

  return {
    ...variant,
    _id:
      keepId && variant._id && OBJECT_ID_HEX_REGEX.test(String(variant._id))
        ? new mongoose.Types.ObjectId(String(variant._id))
        : new mongoose.Types.ObjectId(),
    sku,
    stock,
    trackInventory,
    saleStartAt: variant.saleStartAt ? new Date(variant.saleStartAt) : undefined,
    saleEndAt: variant.saleEndAt ? new Date(variant.saleEndAt) : undefined,
    attributes: Array.isArray(variant.attributes) ? variant.attributes : [],
    images: Array.isArray(variant.images) ? variant.images : [],
  };
};
