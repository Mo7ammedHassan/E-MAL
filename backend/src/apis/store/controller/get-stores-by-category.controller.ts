import { NextFunction, Request, RequestHandler, Response } from "express";
import { getStoresByCategory } from "../services/get-stores-by-category.service";
import { parsePaginationQuery } from "../../../utils/pagination.util";
import { parseFloorQuery } from "./get-all-stores.controller";

/**
 * GET /store/category/:categoryId - Get active stores by category (public)
 */
export const listStoresByCategory: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const categoryIdParam = String(req.params.categoryId || "");
    const { page, limit } = parsePaginationQuery(req.query);
    const floor = parseFloorQuery(req.query.floor);
    const result = await getStoresByCategory(
      categoryIdParam,
      { page, limit },
      floor,
    );

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
