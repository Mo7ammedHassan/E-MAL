import { NextFunction, Request, Response } from "express";
import { ObjectId } from "mongoose";
import authorized from "./authentication";
import AppError from "../utils/app-error";
import hashWithCrypto from "../utils/hash-with-crypto";
import LoginSession from "../apis/auth/models/loginSession.model";

export const extractGuestTokenFromRequest = (req: Request): string => {
  const headerVal = req.headers["x-guest-session"];
  if (typeof headerVal === "string" && headerVal.trim()) {
    return headerVal.trim();
  }
  const cookieVal = req.cookies?.guestSession;
  if (typeof cookieVal === "string" && cookieVal.trim()) {
    return cookieVal.trim();
  }
  return "";
};

/**
 * Authenticates via Bearer JWT if Authorization header is present (never falling back to guest
 * on an invalid/expired/revoked token), otherwise requires a valid active guest session token.
 */
const authOrGuest = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.trim().length > 0) {
      return authorized(req, res, next);
    }

    const rawGuestToken = extractGuestTokenFromRequest(req);
    if (!rawGuestToken) {
      return next(
        new AppError("Authentication or guest session is required", 401),
      );
    }

    const hashed = hashWithCrypto(rawGuestToken);
    const session = await LoginSession.findOne({
      isGuest: true,
      sessionToken: hashed,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    } as any)
      .select("_id")
      .lean();

    if (!session) {
      return next(new AppError("Invalid or expired guest session", 401));
    }

    req.guestSession = {
      id: session._id as unknown as ObjectId,
    };
    return next();
  } catch (err) {
    return next(err);
  }
};

export default authOrGuest;
