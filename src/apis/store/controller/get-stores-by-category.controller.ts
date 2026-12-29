import { NextFunction, Request, RequestHandler, Response } from "express";
import { getStoresByCategory } from "../services/get-stores-by-category.service";
import { parsePaginationQuery } from "../../../utils/pagination.util";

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
    const result = await getStoresByCategory(categoryIdParam, { page, limit });

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
