import { NextFunction, Request, RequestHandler, Response } from "express";
import { Role } from "../apis/auth/models/user.model";
import AppError from "../utils/app-error";

export const isAuthorized = (...roles: Role[]): RequestHandler => {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError("Unauthorized", 401));
    }

    if (!roles.includes(req.user.role)) {
      return next(new AppError("Forbidden", 403));
    }

    return next();
  };
};
