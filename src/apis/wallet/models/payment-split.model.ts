import mongoose from "mongoose";

const { Schema } = mongoose;

export const PAYMENT_SPLIT_STATUSES = [
  "pending",
  "released",
  "reversed",
] as const;

export type PaymentSplitStatus = (typeof PAYMENT_SPLIT_STATUSES)[number];

export interface IPaymentSplit {
  _id: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  paymentId: string;
  storeId: mongoose.Types.ObjectId;
  /** Integer minor units (piasters). */
  grossAmount: number;
  commissionRate: number;
  /** Integer minor units (piasters). */
  commissionAmount: number;
  /** Integer minor units (piasters). */
  netPayoutAmount: number;
  status: PaymentSplitStatus;
  releasedAt?: Date;
  reversedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const nonNegativeIntegerValidator = {
  validator: (value: number) => Number.isInteger(value) && value >= 0,
  message: "Amount must be a non-negative integer number of minor units",
};

const PaymentSplitSchema = new Schema<IPaymentSplit>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    paymentId: {
      type: String,
      required: true,
      trim: true,
    },
    storeId: {
      type: Schema.Types.ObjectId,
      ref: "Store",
      required: true,
    },
    grossAmount: {
      type: Number,
      required: true,
      min: 0,
      validate: nonNegativeIntegerValidator,
    },
    commissionRate: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
    },
    commissionAmount: {
      type: Number,
      required: true,
      min: 0,
      validate: nonNegativeIntegerValidator,
    },
    netPayoutAmount: {
      type: Number,
      required: true,
      min: 0,
      validate: nonNegativeIntegerValidator,
    },
    status: {
      type: String,
      enum: PAYMENT_SPLIT_STATUSES,
      required: true,
      default: "pending",
    },
    releasedAt: {
      type: Date,
    },
    reversedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

PaymentSplitSchema.index({ orderId: 1, storeId: 1 }, { unique: true });
PaymentSplitSchema.index({ storeId: 1, status: 1, createdAt: -1 });
PaymentSplitSchema.index({ status: 1, orderId: 1 });
PaymentSplitSchema.index({ paymentId: 1 });

const PaymentSplit = mongoose.model<IPaymentSplit>(
  "PaymentSplit",
  PaymentSplitSchema,
);

export default PaymentSplit;
