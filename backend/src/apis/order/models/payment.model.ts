import mongoose from "mongoose";

const { Schema } = mongoose;

export const PAYMENT_RECORD_METHODS = ["cod", "kashier"] as const;
export const PAYMENT_PROVIDERS = ["cod", "kashier", "sandbox"] as const;
export const PAYMENT_RECORD_STATUSES = [
  "initiated",
  "pending",
  "paid",
  "failed",
  "refund_pending",
  "refunded",
] as const;

export type PaymentRecordMethod = (typeof PAYMENT_RECORD_METHODS)[number];
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

export interface IPayment {
  _id: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  method: PaymentRecordMethod;
  provider: PaymentProvider;
  providerOrderId: string;
  transactionId?: string;
  refundTransactionId?: string;
  refundIdempotencyKey?: string;
  checkoutUrl?: string;
  phoneNumber?: string;
  /** Positive integer minor units (piasters). */
  amountMinor: number;
  currency: string;
  status: PaymentRecordStatus;
  webhookEventIds: string[];
  rawResponseMeta?: Record<string, unknown>;
  paidAt?: Date;
  failedAt?: Date;
  refundedAt?: Date;
  refundInProgress?: boolean;
  refundAttemptedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPayment>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    method: {
      type: String,
      enum: PAYMENT_RECORD_METHODS,
      required: true,
    },
    provider: {
      type: String,
      enum: PAYMENT_PROVIDERS,
      required: true,
    },
    providerOrderId: {
      type: String,
      required: true,
      trim: true,
    },
    transactionId: {
      type: String,
      trim: true,
    },
    refundTransactionId: {
      type: String,
      trim: true,
    },
    refundIdempotencyKey: {
      type: String,
      trim: true,
    },
    checkoutUrl: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    phoneNumber: {
      type: String,
      trim: true,
    },
    amountMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 1,
        message: "amountMinor must be a positive integer",
      },
    },
    currency: {
      type: String,
      required: true,
      default: "EGP",
      uppercase: true,
      trim: true,
    },
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      required: true,
      default: "initiated",
    },
    webhookEventIds: {
      type: [String],
      default: [],
    },
    rawResponseMeta: {
      type: Schema.Types.Mixed,
    },
    paidAt: {
      type: Date,
    },
    failedAt: {
      type: Date,
    },
    refundedAt: {
      type: Date,
    },
    refundInProgress: {
      type: Boolean,
      default: false,
    },
    refundAttemptedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

PaymentSchema.index({ providerOrderId: 1 }, { unique: true });
PaymentSchema.index({ orderId: 1, createdAt: -1 });
PaymentSchema.index({ userId: 1, createdAt: -1 });
PaymentSchema.index(
  { transactionId: 1 },
  {
    unique: true,
    partialFilterExpression: { transactionId: { $exists: true } },
  },
);
PaymentSchema.index({ status: 1, createdAt: -1 });

const Payment = mongoose.model<IPayment>("Payment", PaymentSchema);

export default Payment;
