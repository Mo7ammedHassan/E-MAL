import mongoose, { ObjectId } from "mongoose";

export const RATING_TARGET_TYPES = ["store", "product"] as const;
export type RatingTargetType = (typeof RATING_TARGET_TYPES)[number];

export interface IRating {
  _id: mongoose.Types.ObjectId;
  userId: ObjectId;
  targetType: RatingTargetType;
  targetId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  rating: number;
  comment?: string;
  createdAt: Date;
  updatedAt: Date;
}

const RatingSchema = new mongoose.Schema<IRating>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    targetType: {
      type: String,
      enum: RATING_TARGET_TYPES,
      required: true,
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: {
        validator: Number.isInteger,
        message: "Rating must be an integer between 1 and 5",
      },
    },
    comment: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
  },
  {
    timestamps: true,
  },
);

RatingSchema.index(
  { userId: 1, targetType: 1, targetId: 1 },
  { unique: true },
);
RatingSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
RatingSchema.index({ userId: 1, createdAt: -1 });

const Rating = mongoose.model<IRating>("Rating", RatingSchema);

export default Rating;
