import mongoose from "mongoose";

const { Schema } = mongoose;

export const WALLET_TYPES = [
  "platform_escrow",
  "platform_commission",
  "platform_delivery_fee",
  "external_clearing",
  "store",
  "rider_cod",
] as const;

export type WalletType = (typeof WALLET_TYPES)[number];

export const SYSTEM_WALLET_CODES = {
  EXTERNAL_CLEARING: "PLATFORM_EXTERNAL_CLEARING",
  ESCROW: "PLATFORM_ESCROW",
  COMMISSION: "PLATFORM_COMMISSION",
  DELIVERY_FEE: "PLATFORM_DELIVERY_FEE",
} as const;

export interface IWallet {
  _id: mongoose.Types.ObjectId;
  type: WalletType;
  code: string;
  storeId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  currency: string;
  /** Integer minor units (piasters: 1 EGP = 100 piasters). */
  pendingBalance: number;
  /** Integer minor units (piasters). */
  availableBalance: number;
  /** Integer minor units (piasters). */
  lockedBalance: number;
  allowNegative: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const integerValidator = {
  validator: Number.isInteger,
  message: "Wallet balance must be an integer number of minor units (piasters)",
};

const WalletSchema = new Schema<IWallet>(
  {
    type: {
      type: String,
      enum: WALLET_TYPES,
      required: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
    },
    storeId: {
      type: Schema.Types.ObjectId,
      ref: "Store",
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    currency: {
      type: String,
      required: true,
      default: "EGP",
      uppercase: true,
      trim: true,
    },
    pendingBalance: {
      type: Number,
      required: true,
      default: 0,
      validate: integerValidator,
    },
    availableBalance: {
      type: Number,
      required: true,
      default: 0,
      validate: integerValidator,
    },
    lockedBalance: {
      type: Number,
      required: true,
      default: 0,
      validate: integerValidator,
    },
    allowNegative: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

WalletSchema.index({ code: 1 }, { unique: true });
WalletSchema.index(
  { storeId: 1 },
  {
    unique: true,
    partialFilterExpression: { storeId: { $exists: true } },
  },
);
WalletSchema.index({ type: 1 });

const Wallet = mongoose.model<IWallet>("Wallet", WalletSchema);

export default Wallet;
