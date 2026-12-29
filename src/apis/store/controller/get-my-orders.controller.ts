import { NextFunction, Request, RequestHandler, Response } from "express";
import {
  getMyOrders,
  getMyOrdersCounts,
} from "../services/get-my-orders.service";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";
import { storeOrdersQuerySchema } from "../validations/store-order.validation";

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

    const rawView =
      typeof req.query.view === "string"
        ? req.query.view.trim() === ""
          ? undefined
          : req.query.view.trim()
        : req.query.view;
    const parsedQuery = storeOrdersQuerySchema.safeParse({ view: rawView });
    if (!parsedQuery.success) {
      throw new AppError(
        parsedQuery.error.issues.map((i) => i.message).join("; ") ||
          "Invalid view query parameter",
        400,
      );
    }

    const { page, limit } = parsePaginationQuery(req.query);
    const result = await getMyOrders(
      storeIdParam,
      userId,
      req.user?.role,
      { page, limit },
      { view: parsedQuery.data.view },
    );

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};

/**
 * GET /store/:storeId/manage/orders/counts - Get live badge counts per operational view
 */
export const getMyOrdersCountsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeIdParam = String(req.params.storeId || "");
    if (!storeIdParam) throw new AppError("Missing storeId", 400);

    const result = await getMyOrdersCounts(
      storeIdParam,
      userId,
      req.user?.role,
    );

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
