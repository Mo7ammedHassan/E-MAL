import mongoose from "mongoose";
import { PAYOUT_METHOD_TYPES, PayoutMethodType } from "./payout-method.model";

const { Schema } = mongoose;

export const PAYOUT_REQUEST_STATUSES = [
  "pending",
  "approved",
  "paid",
  "rejected",
] as const;

export type PayoutRequestStatus = (typeof PAYOUT_REQUEST_STATUSES)[number];

export interface IPayoutMethodSnapshot {
  type: PayoutMethodType;
  accountName: string;
  accountReference: string;
  maskedReference: string;
}

export interface IPayoutRequest {
  _id: mongoose.Types.ObjectId;
  storeId: mongoose.Types.ObjectId;
  requestedBy: mongoose.Types.ObjectId;
  payoutMethodId: mongoose.Types.ObjectId;
  payoutMethodSnapshot: IPayoutMethodSnapshot;
  /** Positive integer minor units (piasters). */
  amountMinor: number;
  currency: string;
  status: PayoutRequestStatus;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  paidBy?: mongoose.Types.ObjectId;
  paidAt?: Date;
  transferReference?: string;
  paidNote?: string;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PayoutMethodSnapshotSchema = new Schema<IPayoutMethodSnapshot>(
  {
    type: {
      type: String,
      enum: PAYOUT_METHOD_TYPES,
      required: true,
    },
    accountName: {
      type: String,
      required: true,
      trim: true,
    },
    accountReference: {
      type: String,
      required: true,
      trim: true,
    },
    maskedReference: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: false },
);

const PayoutRequestSchema = new Schema<IPayoutRequest>(
  {
    storeId: {
      type: Schema.Types.ObjectId,
      ref: "Store",
      required: true,
    },
    requestedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    payoutMethodId: {
      type: Schema.Types.ObjectId,
      ref: "PayoutMethod",
      required: true,
    },
    payoutMethodSnapshot: {
      type: PayoutMethodSnapshotSchema,
      required: true,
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
      enum: PAYOUT_REQUEST_STATUSES,
      required: true,
      default: "pending",
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    reviewedAt: {
      type: Date,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    paidBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    paidAt: {
      type: Date,
    },
    transferReference: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    paidNote: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

PayoutRequestSchema.index({ storeId: 1, createdAt: -1 });
PayoutRequestSchema.index({ status: 1, createdAt: -1 });
PayoutRequestSchema.index(
  { transferReference: 1 },
  {
    unique: true,
    partialFilterExpression: { transferReference: { $exists: true } },
  },
);

const PayoutRequest = mongoose.model<IPayoutRequest>(
  "PayoutRequest",
  PayoutRequestSchema,
);

export default PayoutRequest;
