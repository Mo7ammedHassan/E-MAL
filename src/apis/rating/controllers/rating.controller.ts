import { NextFunction, Request, Response } from "express";
import AppError from "../../../utils/app-error";
import { Role } from "../../auth/models/user.model";
import {
  createRating,
  deleteRating,
  listMyRatings,
  listTargetRatings,
  updateRating,
} from "../services/rating.service";

export const createRatingHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await createRating(userId, req.body);
    res.status(201).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const listStoreRatingsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const data = await listTargetRatings(
      "store",
      String(req.params.storeId),
      req.query as any,
    );
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const listProductRatingsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const data = await listTargetRatings(
      "product",
      String(req.params.productId),
      req.query as any,
    );
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const listMyRatingsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await listMyRatings(userId, req.query as any);
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const updateRatingHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await updateRating(String(req.params.id), userId, req.body);
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const deleteRatingHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    const role = req.user?.role;
    if (!userId || !role) throw new AppError("Unauthorized", 401);

    const data = await deleteRating(
      String(req.params.id),
      userId,
      role as Role,
    );
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};
