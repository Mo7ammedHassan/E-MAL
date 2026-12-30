import { NextFunction, Request, RequestHandler, Response } from "express";
import AppError from "../../../utils/app-error";
import { pickupStoreBag } from "../services/delivery-actions.service";

export const pickupStoreOrderBagHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    const role = req.user?.role;
    if (!userId || !role) throw new AppError("Unauthorized", 401);

    const orderId = String(req.params.orderId);
    const storeId = String(req.params.storeId);
    const order = await pickupStoreBag(orderId, storeId, userId, role);

    res.status(200).json({
      status: "success",
      data: { order },
    });
  } catch (err) {
    next(err);
  }
};
