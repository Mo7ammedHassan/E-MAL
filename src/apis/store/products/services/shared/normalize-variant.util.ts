import mongoose from "mongoose";
import AppError from "../../../../../utils/app-error";
import { validateSaleWindow } from "./validate-sale-window.util";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

/**
 * Normalizes a variant payload into the shape expected by Product document.
 * SKUs are uppercased so uniqueness checks stay consistent and case-insensitive.
 */
export const normalizeVariant = (variant: any, keepId = false) => {
  const sku = String(variant.sku || "").trim().toUpperCase();
  if (!sku) {
    throw new AppError("Variant sku is required", 400);
  }

  validateSaleWindow(variant);

  return {
    ...variant,
    _id:
      keepId && variant._id && OBJECT_ID_HEX_REGEX.test(String(variant._id))
        ? new mongoose.Types.ObjectId(String(variant._id))
        : new mongoose.Types.ObjectId(),
    sku,
    saleStartAt: variant.saleStartAt ? new Date(variant.saleStartAt) : undefined,
    saleEndAt: variant.saleEndAt ? new Date(variant.saleEndAt) : undefined,
    attributes: Array.isArray(variant.attributes) ? variant.attributes : [],
    images: Array.isArray(variant.images) ? variant.images : [],
  };
};
