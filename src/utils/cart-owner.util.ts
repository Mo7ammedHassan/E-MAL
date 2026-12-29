import { Request } from "express";
import { ObjectId } from "mongoose";
import AppError from "./app-error";
import { toObjectId } from "./to-object-id.util";

export type OwnerScope =
  | { userId: ObjectId | string; sessionId?: undefined }
  | { sessionId: ObjectId | string; userId?: undefined };

export type OwnerInput = OwnerScope | ObjectId | string;

export const resolveOwnerFromRequest = (req: Request): OwnerScope => {
  if (req.user?.id) {
    return { userId: req.user.id };
  }
  if (req.guestSession?.id) {
    return { sessionId: req.guestSession.id };
  }
  throw new AppError("Authentication or guest session is required", 401);
};

export const buildOwnerFilter = (
  owner: OwnerInput,
): { userId: any } | { sessionId: any } => {
  if (typeof owner === "object" && owner !== null && "sessionId" in owner && owner.sessionId) {
    return { sessionId: toObjectId(String(owner.sessionId), "sessionId") };
  }
  if (typeof owner === "object" && owner !== null && "userId" in owner && owner.userId) {
    return { userId: toObjectId(String(owner.userId), "userId") };
  }
  return { userId: toObjectId(String(owner), "userId") };
};
