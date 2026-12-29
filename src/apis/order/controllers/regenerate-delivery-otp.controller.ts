import { NextFunction, Request, Response, RequestHandler } from "express";
import AppError from "../../../utils/app-error";
import { regenerateDeliveryOtp } from "../services/regenerate-delivery-otp.service";

export const regenerateDeliveryOtpHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const orderId = String(req.params.orderId || "");

    const result = await regenerateDeliveryOtp(String(userId), orderId);
    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
