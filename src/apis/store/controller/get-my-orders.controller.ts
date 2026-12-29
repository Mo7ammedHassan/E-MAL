import { NextFunction, Request, RequestHandler, Response } from "express";
import { getMyOrders } from "../services/get-my-orders.service";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";

/**
 * GET /store/:storeId/manage/orders - Get orders for a store (owner/admin)
 */
export const getMyOrdersHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeIdParam = String(req.params.storeId || "");
    if (!storeIdParam) throw new AppError("Missing storeId", 400);

    const { page, limit } = parsePaginationQuery(req.query);
    const result = await getMyOrders(storeIdParam, userId, req.user?.role, {
      page,
      limit,
    });

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
