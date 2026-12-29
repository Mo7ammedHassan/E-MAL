import { NextFunction, Request, RequestHandler, Response } from "express";
import {
  getAllActiveStores,
  getAllStoresAdmin,
} from "../services/get-all-stores.service";
import { Role } from "../../auth/models/user.model";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";

/**
 * GET /store & GET /store/admin - Get all stores with bounded pagination
 * Users see only active stores
 * Admin can filter by status (?active=true|false)
 */
export const listAllStores: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.user;
    const { page, limit } = parsePaginationQuery(req.query);

    let result;
    if (user && user.role === Role.ADMIN) {
      const rawActive = req.query.active;
      let filter: boolean | undefined = undefined;

      if (rawActive !== undefined) {
        if (typeof rawActive !== "string") {
          throw new AppError(
            "Invalid active query parameter. Expected 'true' or 'false'",
            400,
          );
        }
        const trimmed = rawActive.trim();
        if (trimmed === "true") {
          filter = true;
        } else if (trimmed === "false") {
          filter = false;
        } else if (trimmed !== "") {
          throw new AppError(
            "Invalid active query parameter. Expected 'true' or 'false'",
            400,
          );
        }
      }

      result = await getAllStoresAdmin(filter, { page, limit });
    } else {
      result = await getAllActiveStores({ page, limit });
    }

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
