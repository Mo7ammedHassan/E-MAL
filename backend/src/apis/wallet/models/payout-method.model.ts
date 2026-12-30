import mongoose from "mongoose";

const { Schema } = mongoose;

export const PAYOUT_METHOD_TYPES = [
  "BANK",
  "VODAFONE",
  "ETISALAT",
  "ORANGE",
] as const;

export type PayoutMethodType = (typeof PAYOUT_METHOD_TYPES)[number];

export interface IPayoutMethod {
  _id: mongoose.Types.ObjectId;
  storeId: mongoose.Types.ObjectId;
  type: PayoutMethodType;
  accountName: string;
  accountReference: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Masks an account/wallet reference for safe display in list/store views,
 * preserving only the trailing 4 characters.
 */
export const maskAccountReference = (reference: string): string => {
  const cleaned = String(reference || "").trim();
  if (cleaned.length <= 4) {
    return "*".repeat(cleaned.length);
  }
  return `${"*".repeat(cleaned.length - 4)}${cleaned.slice(-4)}`;
};

const PayoutMethodSchema = new Schema<IPayoutMethod>(
  {
    storeId: {
      type: Schema.Types.ObjectId,
      ref: "Store",
      required: true,
    },
    type: {
      type: String,
      enum: PAYOUT_METHOD_TYPES,
      required: true,
    },
    accountName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    accountReference: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
    isDefault: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  {
    timestamps: true,
  },
);

PayoutMethodSchema.index({ storeId: 1, isActive: 1, createdAt: -1 });
PayoutMethodSchema.index(
  { storeId: 1, isDefault: 1 },
  {
    unique: true,
    partialFilterExpression: { isDefault: true },
  },
);
PayoutMethodSchema.index(
  { storeId: 1, type: 1, accountReference: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
  },
);

const PayoutMethod = mongoose.model<IPayoutMethod>(
  "PayoutMethod",
  PayoutMethodSchema,
);

export default PayoutMethod;
