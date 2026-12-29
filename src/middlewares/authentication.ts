import mongoose, { ObjectId } from "mongoose";
import { NextFunction, Request, Response } from "express";
import AppError from "../utils/app-error";
import { verifyAuthToken } from "../utils/jwt-verification";
import User, { Role } from "../apis/auth/models/user.model";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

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

    const userId = new mongoose.Types.ObjectId(decoded.id) as unknown as ObjectId;
    const currentUser = await User.findById(userId)
      .select("role email isActive deletedAt tokenVersion")
      .lean();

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
