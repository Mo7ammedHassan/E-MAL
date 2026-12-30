import { NextFunction, Request, RequestHandler, Response } from "express";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";
import {
  getPlatformWalletOverview,
  getStorePaymentSplits,
  getStoreWalletSummary,
  getStoreWalletTransactions,
} from "../services/get-wallet.service";

export const getPlatformWalletOverviewHandler: RequestHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const overview = await getPlatformWalletOverview();
    res.status(200).json({
      status: "success",
      data: overview,
    });
  } catch (err: any) {
    next(err);
  }
};

export const getStoreWalletSummaryHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");

    const summary = await getStoreWalletSummary(
      storeId,
      String(userId),
      req.user?.role,
    );
    res.status(200).json({
      status: "success",
      data: summary,
    });
  } catch (err: any) {
    next(err);
  }
};

export const getStoreWalletTransactionsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");
    const { page, limit } = parsePaginationQuery(req.query);

    const result = await getStoreWalletTransactions(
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

export const getStorePaymentSplitsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const storeId = String(req.params.storeId || "");
    const { page, limit } = parsePaginationQuery(req.query);

    const result = await getStorePaymentSplits(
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
