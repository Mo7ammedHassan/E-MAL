import { NextFunction, Request, Response, RequestHandler } from "express";
import AppError from "../../../utils/app-error";
import { refundOrderPayment } from "../services/refund-order-payment.service";

export const refundOrderPaymentHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const orderId = String(req.params.orderId || "");

    const result = await refundOrderPayment({
      orderId,
      actorId: String(userId),
      reason: req.body?.reason,
    });

    res.status(200).json({
      status: "success",
      message: result.alreadyRefunded
        ? "Order payment was already refunded"
        : "Order payment refunded successfully",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
