import mongoose from "mongoose";
import ILoginSession from "../types/loginSession.types";

export const LoginSessionSchema = new mongoose.Schema<ILoginSession>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: function (this: ILoginSession) {
        return !this.isGuest;
      },
    },
    refreshToken: {
      type: String,
      required: function (this: ILoginSession) {
        return !this.isGuest;
      },
    },
    isGuest: {
      type: Boolean,
      default: false,
    },
    sessionToken: {
      type: String,
      required: function (this: ILoginSession) {
        return Boolean(this.isGuest);
      },
    },
    ip: {
      type: String,
      default: null,
    },
    userAgent: {
      type: String,
      default: null,
    },
    lastUsedAt: {
      type: Date,
      default: null,
    },
    revokedAt: {
      type: Date,
      default: null,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

// Explicit indexes (partial unique so guest sessions without refreshToken & regular sessions without sessionToken never collide).
LoginSessionSchema.index({ userId: 1 });
LoginSessionSchema.index(
  { refreshToken: 1 },
  {
    unique: true,
    partialFilterExpression: { refreshToken: { $type: "string" } },
  },
);
LoginSessionSchema.index(
  { sessionToken: 1 },
  {
    unique: true,
    partialFilterExpression: { sessionToken: { $type: "string" } },
  },
);
// TTL index: expire documents once expiresAt has passed
LoginSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const LoginSession = mongoose.model<ILoginSession>(
  "LoginSession",
  LoginSessionSchema,
);

export default LoginSession;
