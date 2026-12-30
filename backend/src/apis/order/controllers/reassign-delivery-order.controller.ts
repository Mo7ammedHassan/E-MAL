import { NextFunction, Request, Response, RequestHandler } from "express";
import AppError from "../../../utils/app-error";
import { reassignDeliveryOrder } from "../services/delivery-actions.service";
import { ReassignDeliveryInput } from "../validations/assign-delivery.validation";

export const reassignDeliveryOrderHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError("Unauthorized", 401);

    const orderId = String(req.params.orderId || "");
    const payload = req.body as ReassignDeliveryInput;
    const order = await reassignDeliveryOrder(
      orderId,
      adminId,
      payload.riderId,
    );

    res.status(200).json({
      status: "success",
      message: payload.riderId
        ? "Delivery reassigned successfully"
        : "Delivery unassigned successfully",
      data: { order },
    });
  } catch (err: any) {
    next(err);
  }
};
