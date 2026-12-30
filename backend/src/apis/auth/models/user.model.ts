import mongoose, { ObjectId } from "mongoose";
import { Schema } from "mongoose";
import {
  invalidateAllAuthUsersCache,
  invalidateAuthUserCache,
} from "../../../services/cache-invalidation.util";
import logger from "../../../utils/logger";
import PushSubscription from "../../notifications/model/push-subscription.model";
export enum Role {
  ADMIN = "admin",
  USER = "user",
  OWNER = "owner",
  ACCOUNTING = "accounting",
  FULFILLMENT = "fulfillment",
}
export interface IUser {
  _id: ObjectId;
  email: string;
  name: string;
  phoneNumber: string;
  role: Role;
  isActive: boolean;
  hashPassword: string;
  isEmailVerified: boolean;
  isPhoneVerified: boolean;
  passwordChangedAt?: Date | null;
  tokenVersion: number;
  deletedAt: Date | null;
}

const UserSchema = new Schema<IUser>(
  {
    _id: {
      type:mongoose.Schema.Types.ObjectId,
      auto: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
    },
    name: {
      type: String,
      required: true,
    },
    phoneNumber: {
      type: String,
      sparse: true,
      unique: true,
    },
    isPhoneVerified: {
      type: Boolean,
      default: false
    },
    role: {
      type: String,
      enum: Object.values(Role),
      default: Role.USER,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    hashPassword: {
      type: String,
      required: true,
      select: false,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);
const extractIdsFromFilter = (filter: any): string[] => {
  const id = filter?._id;
  if (!id) return [];
  if (typeof id === "string" || id instanceof mongoose.Types.ObjectId) {
    return [String(id)];
  }
  if (typeof id === "object") {
    if (
      id.$eq &&
      (typeof id.$eq === "string" || id.$eq instanceof mongoose.Types.ObjectId)
    ) {
      return [String(id.$eq)];
    }
    if (Array.isArray(id.$in)) {
      return id.$in
        .filter(
          (v: unknown) =>
            typeof v === "string" || v instanceof mongoose.Types.ObjectId,
        )
        .map((v: unknown) => String(v));
    }
  }
  return [];
};

const revokeUserRealtimeAndPush = (userId: string) => {
  try {
    // Lazy require avoids circular init between user.model.ts and socket.server.ts.
    const { disconnectUserSockets } = require("../../../socket/socket.server") as {
      disconnectUserSockets?: (id: string) => void;
    };
    disconnectUserSockets?.(userId);
  } catch {
    // Ignore when socket server is not initialized.
  }
  void PushSubscription.updateMany(
    { userId, isActive: true } as any,
    { $set: { isActive: false } },
  ).catch((err) => {
    logger.warn(
      { err: err?.message || String(err), userId },
      "[User] Failed to deactivate PushSubscriptions on revocation",
    );
  });
};

const updateDisablesUser = (update: unknown): boolean => {
  if (!update) return false;
  if (Array.isArray(update)) {
    return update.some((stage) => updateDisablesUser(stage));
  }
  if (typeof update !== "object") return false;
  const u = update as Record<string, any>;
  const sets = u.$set && typeof u.$set === "object" ? u.$set : u;
  if (
    sets?.isActive === false ||
    (sets?.deletedAt !== undefined && sets?.deletedAt !== null)
  ) {
    return true;
  }
  if (u.$unset && typeof u.$unset === "object" && "isActive" in u.$unset) {
    return true;
  }
  if (
    u.$currentDate &&
    typeof u.$currentDate === "object" &&
    "deletedAt" in u.$currentDate
  ) {
    return true;
  }
  return false;
};

const evictAuthCacheFromQuery = (
  query: any,
  doc?: any,
  options: { forceRevoke?: boolean } = {},
) => {
  // Skip premature eviction inside an active transaction (callers evict post-commit).
  if (query?.getOptions?.()?.session) return;
  const queryOpts = query?.getOptions?.() || {};
  const returnedDocIsAfter =
    queryOpts.returnDocument === "after" || queryOpts.new === true;
  const disablesUser =
    options.forceRevoke === true ||
    updateDisablesUser(query?.getUpdate?.()) ||
    (returnedDocIsAfter &&
      (doc?.isActive === false ||
        (doc?.deletedAt !== undefined && doc?.deletedAt !== null)));

  if (doc?._id) {
    const idStr = String(doc._id);
    void invalidateAuthUserCache(idStr);
    if (disablesUser) revokeUserRealtimeAndPush(idStr);
    return;
  }
  const ids = extractIdsFromFilter(query?.getQuery?.());
  if (ids.length > 0) {
    for (const id of ids) {
      void invalidateAuthUserCache(id);
      if (disablesUser) revokeUserRealtimeAndPush(id);
    }
    return;
  }
  // Non-_id single-doc filter (e.g., { email }) — clear auth namespace safely.
  void invalidateAllAuthUsersCache();
};

UserSchema.post("save", (doc: any) => {
  if (doc?.$session?.()) return;
  if (doc?._id) {
    const idStr = String(doc._id);
    void invalidateAuthUserCache(idStr);
    if (
      doc.isActive === false ||
      (doc.deletedAt !== undefined && doc.deletedAt !== null)
    ) {
      revokeUserRealtimeAndPush(idStr);
    }
  }
});
UserSchema.post("updateOne", function () {
  evictAuthCacheFromQuery(this);
});
UserSchema.post("findOneAndUpdate", function (doc: any) {
  evictAuthCacheFromQuery(this, doc);
});
UserSchema.post("deleteOne", function () {
  evictAuthCacheFromQuery(this, undefined, { forceRevoke: true });
});
UserSchema.post("findOneAndDelete", function (doc: any) {
  evictAuthCacheFromQuery(this, doc, { forceRevoke: true });
});
UserSchema.post("replaceOne", function () {
  evictAuthCacheFromQuery(this);
});
UserSchema.post("findOneAndReplace", function (doc: any) {
  evictAuthCacheFromQuery(this, doc);
});
UserSchema.post("updateMany", function () {
  if (!this.getOptions?.()?.session) void invalidateAllAuthUsersCache();
});
UserSchema.post("deleteMany", function () {
  if (!this.getOptions?.()?.session) void invalidateAllAuthUsersCache();
});

const User = mongoose.model<IUser>("User", UserSchema);
export default User;
