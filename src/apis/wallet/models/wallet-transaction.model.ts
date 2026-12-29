import mongoose from "mongoose";

const { Schema } = mongoose;

export const WALLET_TRANSACTION_TYPES = [
  "payment_hold",
  "store_credit_pending",
  "commission_deduct",
  "delivery_fee_credit",
  "release_to_available",
  "refund_debit",
  "payout_hold",
  "payout_completed",
  "cod_liability",
  "cod_settlement",
] as const;

export type WalletTransactionType = (typeof WALLET_TRANSACTION_TYPES)[number];

export const WALLET_BUCKETS = ["pending", "available", "locked"] as const;
export type WalletBucket = (typeof WALLET_BUCKETS)[number];

export const LEDGER_DIRECTIONS = ["debit", "credit"] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];

export interface IWalletTransaction {
  _id: mongoose.Types.ObjectId;
  journalId: string;
  walletId: mongoose.Types.ObjectId;
  counterpartyWalletId: mongoose.Types.ObjectId;
  orderId?: mongoose.Types.ObjectId;
  paymentId?: string;
  idempotencyKey: string;
  type: WalletTransactionType;
  direction: LedgerDirection;
  bucket: WalletBucket;
  /** Strictly positive integer minor units (piasters). */
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  actorId?: mongoose.Types.ObjectId;
  note?: string;
  createdAt: Date;
}

const integerValidator = {
  validator: Number.isInteger,
  message: "Ledger value must be an integer number of minor units (piasters)",
};

const WalletTransactionSchema = new Schema<IWalletTransaction>(
  {
    journalId: {
      type: String,
      required: true,
      trim: true,
    },
    walletId: {
      type: Schema.Types.ObjectId,
      ref: "Wallet",
      required: true,
    },
    counterpartyWalletId: {
      type: Schema.Types.ObjectId,
      ref: "Wallet",
      required: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
    },
    paymentId: {
      type: String,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: WALLET_TRANSACTION_TYPES,
      required: true,
    },
    direction: {
      type: String,
      enum: LEDGER_DIRECTIONS,
      required: true,
    },
    bucket: {
      type: String,
      enum: WALLET_BUCKETS,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 1,
      validate: integerValidator,
    },
    balanceBefore: {
      type: Number,
      required: true,
      validate: integerValidator,
    },
    balanceAfter: {
      type: Number,
      required: true,
      validate: integerValidator,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    note: {
      type: String,
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

const rejectLedgerMutation = function () {
  throw new Error("WalletTransaction ledger entries are immutable");
};

// Note: raw driver `collection.*` operations always bypass Mongoose middleware.
WalletTransactionSchema.pre("save", function () {
  if (!this.isNew) {
    throw new Error("WalletTransaction ledger entries are immutable");
  }
});
WalletTransactionSchema.pre(
  "updateOne",
  { document: true, query: true },
  rejectLedgerMutation,
);
WalletTransactionSchema.pre("updateMany", rejectLedgerMutation);
WalletTransactionSchema.pre("findOneAndUpdate", rejectLedgerMutation);
WalletTransactionSchema.pre("replaceOne", rejectLedgerMutation);
WalletTransactionSchema.pre("findOneAndReplace", rejectLedgerMutation);
WalletTransactionSchema.pre(
  "deleteOne",
  { document: true, query: true },
  rejectLedgerMutation,
);
WalletTransactionSchema.pre("deleteMany", rejectLedgerMutation);
WalletTransactionSchema.pre("findOneAndDelete", rejectLedgerMutation);
WalletTransactionSchema.pre("bulkWrite", rejectLedgerMutation);

WalletTransactionSchema.index({ idempotencyKey: 1 }, { unique: true });
WalletTransactionSchema.index({ journalId: 1 });
WalletTransactionSchema.index({ walletId: 1, createdAt: -1 });
WalletTransactionSchema.index({ orderId: 1, createdAt: -1 });
WalletTransactionSchema.index({ type: 1, createdAt: -1 });

const WalletTransaction = mongoose.model<IWalletTransaction>(
  "WalletTransaction",
  WalletTransactionSchema,
);

export default WalletTransaction;
