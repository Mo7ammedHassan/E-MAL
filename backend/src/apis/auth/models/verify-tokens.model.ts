import mongoose, { ObjectId } from "mongoose";

export enum TokenTypes {
  VERIFICATION = "verify",
  PASSWORD_RESET = "reset",
  PHONE_VERIFICATION = "phone_verify",
}

export interface IVerifyTokens {
  _id: mongoose.Types.ObjectId;
  token: string;
  type: TokenTypes;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  used: boolean;
  attempts: number;
  resendCount: number;
  lastSentAt: Date;
  userId: ObjectId;
  verifiedAt?: Date | null;
}

export const VerifyTokensSchema = new mongoose.Schema<IVerifyTokens>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    token: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: Object.values(TokenTypes),
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    used: {
      type: Boolean,
      default: false,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    resendCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastSentAt: {
      type: Date,
      default: () => new Date(),
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

VerifyTokensSchema.index({ userId: 1, type: 1, used: 1 });
VerifyTokensSchema.index(
  { userId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { used: false },
  },
);
VerifyTokensSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const VerifyTokens = mongoose.model("VerifyTokens", VerifyTokensSchema);

export default VerifyTokens;
