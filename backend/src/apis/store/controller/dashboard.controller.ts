import { Request, Response, NextFunction } from "express";
import { getStoreDashboard } from "../services/store-stats.service";
import { ensureStoreForOwnerLean } from "../products/services/shared/ensure-store-for-owner.util";
import AppError from "../../../utils/app-error";

export const getDashboardHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.user;
    if (!user) throw new AppError("Unauthorized", 401);

    const storeId = String(req.params.storeId || "");
    const { sid } = await ensureStoreForOwnerLean(storeId, user.id, user.role);
    const stats = await getStoreDashboard(sid);

    res.status(200).json({ status: "success", data: stats });
  } catch (err: any) {
    next(err);
  }
};
