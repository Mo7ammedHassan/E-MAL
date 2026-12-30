import { Request } from "express";
import mongoose, { ObjectId } from "mongoose";
import AppError from "./app-error";
import { toObjectId } from "./to-object-id.util";

type OwnerIdLike = mongoose.Types.ObjectId | ObjectId | string;

export type OwnerScope =
  | { userId: OwnerIdLike; sessionId?: undefined }
  | { sessionId: OwnerIdLike; userId?: undefined };

export type OwnerInput = OwnerScope | OwnerIdLike;

export const resolveOwnerFromRequest = (req: Request): OwnerScope => {
  if (req.user?.id) {
    return { userId: req.user.id };
  }
  if (req.guestSession?.id) {
    return { sessionId: req.guestSession.id };
  }
  throw new AppError("Authentication or guest session is required", 401);
};

/**
 * Plain owner document fields suitable for $setOnInsert / create().
 */
export const buildOwnerFilter = (
  owner: OwnerInput,
): { userId: any } | { sessionId: any } => {
  if (
    typeof owner === "object" &&
    owner !== null &&
    "sessionId" in owner &&
    owner.sessionId
  ) {
    return { sessionId: toObjectId(String(owner.sessionId), "sessionId") };
  }
  if (
    typeof owner === "object" &&
    owner !== null &&
    "userId" in owner &&
    owner.userId
  ) {
    return { userId: toObjectId(String(owner.userId), "userId") };
  }
  return { userId: toObjectId(String(owner), "userId") };
};

/**
 * Indexed query predicate matching the partial unique indexes
 * ({ userId: { $type: "objectId" } } / { sessionId: { $type: "objectId" } })
 * so MongoDB always selects IXSCAN instead of falling back to COLLSCAN.
 */
export const buildOwnerQuery = (owner: OwnerInput): Record<string, unknown> => {
  const plain = buildOwnerFilter(owner);
  if ("sessionId" in plain) {
    return { sessionId: { $eq: plain.sessionId, $type: "objectId" } };
  }
  return { userId: { $eq: plain.userId, $type: "objectId" } };
};
