import { NextFunction, Request, Response } from "express";
import AppError from "../../../utils/app-error";
import {
  createReport,
  listAdminReports,
  listMyReports,
  reviewReport,
} from "../services/report.service";
import { listAdminReportsQuerySchema } from "../validations/report.validation";

export const createReportHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await createReport(userId, req.body);
    res.status(201).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const listMyReportsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await listMyReports(userId, req.query as any);
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const listAdminReportsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const parsed = listAdminReportsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        parsed.error.issues.map((i) => i.message).join("; ") || "Invalid query parameters",
        400,
      );
    }
    const data = await listAdminReports(parsed.data);
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const reviewReportHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError("Unauthorized", 401);

    const data = await reviewReport(String(req.params.id), adminId, req.body);
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};
