import { NextFunction, Request, RequestHandler, Response } from "express";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";
import {
  createStorePayoutMethod,
  deleteStorePayoutMethod,
  listStorePayoutMethods,
  updateStorePayoutMethod,
} from "../services/payout-method.service";
import {
  createStorePayoutRequest,
  listStorePayoutRequests,
} from "../services/payout-request.service";

export const listStorePayoutMethodsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");

    const payoutMethods = await listStorePayoutMethods(
      storeId,
      String(userId),
      req.user?.role,
    );
    res.status(200).json({
      status: "success",
      data: { payoutMethods, total: payoutMethods.length },
    });
  } catch (err: any) {
    next(err);
  }
};

export const createStorePayoutMethodHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");

    const payoutMethod = await createStorePayoutMethod(
      storeId,
      String(userId),
      req.user?.role,
      req.body,
    );
    res.status(201).json({
      status: "success",
      message: "Payout method added successfully",
      data: { payoutMethod },
    });
  } catch (err: any) {
    next(err);
  }
};

export const updateStorePayoutMethodHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");
    const methodId = String(req.params.methodId || "");

    const payoutMethod = await updateStorePayoutMethod(
      storeId,
      methodId,
      String(userId),
      req.user?.role,
      req.body,
    );
    res.status(200).json({
      status: "success",
      message: "Payout method updated successfully",
      data: { payoutMethod },
    });
  } catch (err: any) {
    next(err);
  }
};

export const deleteStorePayoutMethodHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");
    const methodId = String(req.params.methodId || "");

    const result = await deleteStorePayoutMethod(
      storeId,
      methodId,
      String(userId),
      req.user?.role,
    );
    res.status(200).json({
      status: "success",
      message: result.message,
    });
  } catch (err: any) {
    next(err);
  }
};

export const listStorePayoutRequestsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");
    const { page, limit } = parsePaginationQuery(req.query);

    const result = await listStorePayoutRequests(
      storeId,
      String(userId),
      req.user?.role,
      { page, limit },
    );
    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};

export const createStorePayoutRequestHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");

    const payout = await createStorePayoutRequest(
      storeId,
      String(userId),
      req.user?.role,
      req.body,
    );
    res.status(201).json({
      status: "success",
      message: "Payout request submitted successfully",
      data: { payout },
    });
  } catch (err: any) {
    next(err);
  }
};
