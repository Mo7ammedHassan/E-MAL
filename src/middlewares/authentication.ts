import mongoose, { ObjectId } from "mongoose";
import { NextFunction, Request, Response } from "express";
import environment from "../config/environment";
import AppError from "../utils/app-error";
import { verifyAuthToken } from "../utils/jwt-verification";
import User, { Role } from "../apis/auth/models/user.model";
import cacheService from "../services/cache.service";
import { CACHE_NS } from "../services/cache-invalidation.util";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

interface CachedAuthUser {
  role: Role;
  email: string;
  isActive: boolean;
  deletedAt: string | null;
  tokenVersion: number;
}

const authorized = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    let token = "";
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    }
    if (!token) {
      return next(
        new AppError("You are not logged in. Please log in to get access", 401),
      );
    }

    const decoded = verifyAuthToken(token);
    if (!decoded.id || !OBJECT_ID_HEX_REGEX.test(decoded.id)) {
      return next(
        new AppError("Your login token is invalid. Please log in again.", 401),
      );
    }

    const authCacheKey = decoded.id.toLowerCase();
    const userId = new mongoose.Types.ObjectId(authCacheKey) as unknown as ObjectId;
    let currentUser = await cacheService.get<CachedAuthUser>(
      CACHE_NS.AUTH_USER,
      authCacheKey,
      { versioned: false },
    );

    if (!currentUser) {
      const dbUser = await User.findById(userId)
        .select("role email isActive deletedAt tokenVersion")
        .lean();

      if (dbUser) {
        currentUser = {
          role: dbUser.role,
          email: dbUser.email,
          isActive: dbUser.isActive,
          deletedAt: dbUser.deletedAt ? new Date(dbUser.deletedAt).toISOString() : null,
          tokenVersion: dbUser.tokenVersion ?? 0,
        };
        await cacheService.set(
          CACHE_NS.AUTH_USER,
          authCacheKey,
          currentUser,
          environment.AUTH_CACHE_TTL_SECONDS,
          { versioned: false },
        );
      }
    }

    if (
      !currentUser ||
      currentUser.isActive !== true ||
      currentUser.deletedAt !== null
    ) {
      return next(
        new AppError(
          "This token is valid but the user account is no longer active or has been deleted. Please log in again.",
          401,
        ),
      );
    }

    if ((decoded.tokenVersion ?? -1) !== (currentUser.tokenVersion ?? 0)) {
      return next(
        new AppError("Your session has been revoked. Please log in again.", 401),
      );
    }

    req.user = {
      id: userId,
      role: currentUser.role.toLowerCase() as Role,
      email: currentUser.email,
    };
    next();
  } catch (err: any) {
    if (err?.name === "TokenExpiredError") {
      return next(
        new AppError("Your session has expired. Please log in again.", 401),
      );
    }
    if (err?.name === "JsonWebTokenError" || err?.name === "NotBeforeError") {
      return next(
        new AppError("Your login token is invalid. Please log in again.", 401),
      );
    }
    next(err);
  }
};

export default authorized;
