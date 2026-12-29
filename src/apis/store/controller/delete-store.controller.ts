import { NextFunction, Request, RequestHandler, Response } from "express";
import {
  softDeleteStore,
  hardDeleteStore,
} from "../services/delete-store.service";
import { Role } from "../../auth/models/user.model";
import AppError from "../../../utils/app-error";

/**
 * PATCH /store/:storeId/soft-delete - Soft delete (deactivate) store
 */
export const softDeleteStoreHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.user;
    if (!user) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || req.params.id || "");

    const result = await softDeleteStore(storeId, user.id, user.role);

    res.status(200).json({
      status: "success",
      message: result.message,
    });
  } catch (err: any) {
    next(err);
  }
};

/**
 * DELETE /store/:storeId/manage/delete - Soft-delete store and cascade (admin only)
 */
export const hardDeleteStoreHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.user;
    if (!user) throw new AppError("Unauthorized", 401);

    if (user.role !== Role.ADMIN) {
      throw new AppError("Only admin can delete stores", 403);
    }

    const storeId = String(req.params.storeId || req.params.id || "");
    const result = await hardDeleteStore(storeId);

    res.status(200).json({
      status: "success",
      message: result.message,
    });
  } catch (err: any) {
    next(err);
  }
};
