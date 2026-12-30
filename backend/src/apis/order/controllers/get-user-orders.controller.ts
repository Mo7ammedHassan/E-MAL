import { NextFunction, Request, Response, RequestHandler } from "express";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";
import { parseOptionalCursor } from "../../../utils/cursor-pagination.util";
import { getUserOrders } from "../services/get-user-orders.service";

export const getUserOrdersHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const { page, limit } = parsePaginationQuery(req.query);
    const cursor = parseOptionalCursor(req.query);
    const result = await getUserOrders(userId, { page, limit, cursor });
    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
