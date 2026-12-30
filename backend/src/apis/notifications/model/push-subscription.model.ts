import mongoose, { ObjectId } from "mongoose";

export interface IPushSubscription {
  _id: mongoose.Types.ObjectId;
  userId: ObjectId;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const PushSubscriptionSchema = new mongoose.Schema<IPushSubscription>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    endpoint: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2048,
    },
    keys: {
      p256dh: {
        type: String,
        required: true,
        trim: true,
        maxlength: 512,
      },
      auth: {
        type: String,
        required: true,
        trim: true,
        maxlength: 256,
      },
    },
    userAgent: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  },
);

PushSubscriptionSchema.index({ userId: 1, endpoint: 1 }, { unique: true });
PushSubscriptionSchema.index({ userId: 1, isActive: 1 });

const PushSubscription = mongoose.model<IPushSubscription>(
  "PushSubscription",
  PushSubscriptionSchema,
);

export default PushSubscription;
