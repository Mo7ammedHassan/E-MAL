import { NextFunction, Request, RequestHandler, Response } from "express";
import { getStoresByCategory } from "../services/get-stores-by-category.service";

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
    const stores = await getStoresByCategory(categoryIdParam);

    res.status(200).json({
      status: "success",
      data: {
        stores,
        total: stores.length,
      },
    });
  } catch (err: any) {
    next(err);
  }
};
