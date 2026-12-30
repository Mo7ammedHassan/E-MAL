import mongoose from "mongoose";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import Store from "../../store/models/store.model";
import Category from "../../category/models/category.model";

export interface CommissionSplitResult {
  grossAmount: number;
  commissionRate: number;
  commissionAmount: number;
  netPayoutAmount: number;
}

/**
 * Resolves commission rate precedence:
 *   1. Store override (`store.commissionRate`)
 *   2. Category override (`category.commissionRate`)
 *   3. Global default (`environment.DEFAULT_COMMISSION_RATE`)
 *
 * Uses raw `Store.collection.findOne` so soft-deleted stores still resolve
 * their rate if an existing order settles or refunds after store deletion.
 */
export const resolveStoreCommissionRate = async (
  storeId: mongoose.Types.ObjectId | string,
  session?: mongoose.ClientSession,
): Promise<number> => {
  const sid =
    storeId instanceof mongoose.Types.ObjectId
      ? storeId
      : new mongoose.Types.ObjectId(String(storeId));

  const storeDoc = (await Store.collection.findOne(
    { _id: sid },
    { projection: { commissionRate: 1, categoryId: 1 }, session },
  )) as { commissionRate?: number; categoryId?: mongoose.Types.ObjectId } | null;

  if (storeDoc?.commissionRate != null) {
    return storeDoc.commissionRate;
  }

  if (storeDoc?.categoryId) {
    const query = Category.findById(storeDoc.categoryId)
      .select("commissionRate")
      .lean();
    if (session) {
      query.session(session);
    }
    const categoryDoc = (await query) as { commissionRate?: number } | null;
    if (categoryDoc?.commissionRate != null) {
      return categoryDoc.commissionRate;
    }
  }

  return environment.DEFAULT_COMMISSION_RATE;
};

/**
 * Computes exact integer-piaster commission split guaranteeing:
 *   commissionAmount + netPayoutAmount === grossMinor
 */
export const computeCommissionSplit = (
  grossMinor: number,
  commissionRate: number,
): CommissionSplitResult => {
  if (!Number.isInteger(grossMinor) || grossMinor < 0) {
    throw new AppError(
      "grossAmount must be a non-negative integer number of minor units",
      400,
    );
  }

  if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 1) {
    throw new AppError("commissionRate must be between 0 and 1", 400);
  }

  const commissionAmount = Math.min(
    grossMinor,
    Math.max(0, Math.round(grossMinor * commissionRate)),
  );
  const netPayoutAmount = grossMinor - commissionAmount;

  return {
    grossAmount: grossMinor,
    commissionRate,
    commissionAmount,
    netPayoutAmount,
  };
};
