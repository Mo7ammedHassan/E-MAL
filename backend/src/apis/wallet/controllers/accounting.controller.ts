import { NextFunction, Request, RequestHandler, Response } from "express";
import AppError from "../../../utils/app-error";
import { parsePaginationQuery } from "../../../utils/pagination.util";
import {
  exportAccountingLedgerCsv,
  getAccountingDashboard,
  getAccountingLedger,
} from "../services/accounting.service";
import {
  listRidersUnsettledCod,
  settleRiderCodCash,
} from "../services/cod-settlement.service";
import {
  approvePayoutRequest,
  listAccountingPayoutRequests,
  markPayoutRequestPaid,
  rejectPayoutRequest,
} from "../services/payout-request.service";

const readOptionalStringQuery = (raw: unknown): string | undefined => {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new AppError("Invalid query parameter", 400);
  }
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
};

export const getAccountingDashboardHandler: RequestHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const dashboard = await getAccountingDashboard();
    res.status(200).json({
      status: "success",
      data: dashboard,
    });
  } catch (err: any) {
    next(err);
  }
};

export const getAccountingLedgerHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const filters = {
      type: readOptionalStringQuery(req.query.type),
      walletId: readOptionalStringQuery(req.query.walletId),
      orderId: readOptionalStringQuery(req.query.orderId),
      from: readOptionalStringQuery(req.query.from),
      to: readOptionalStringQuery(req.query.to),
    };
    const format = readOptionalStringQuery(req.query.format);

    if (format === "csv") {
      const { csv, truncated } = await exportAccountingLedgerCsv(filters);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="ledger-export.csv"',
      );
      if (truncated) {
        res.setHeader("X-Export-Truncated", "true");
      }
      res.status(200).send(csv);
      return;
    }

    if (format && format !== "json") {
      throw new AppError("Invalid format parameter. Expected 'json' or 'csv'", 400);
    }

    const { page, limit } = parsePaginationQuery(req.query);
    const result = await getAccountingLedger(filters, { page, limit });
    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};

export const listAccountingPayoutsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const status = readOptionalStringQuery(req.query.status);
    const storeId = readOptionalStringQuery(req.query.storeId);
    const { page, limit } = parsePaginationQuery(req.query);

    const result = await listAccountingPayoutRequests(
      { status, storeId },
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

export const approvePayoutHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const payoutId = String(req.params.payoutId || "");

    const payout = await approvePayoutRequest(payoutId, String(userId));
    res.status(200).json({
      status: "success",
      message: "Payout request approved",
      data: { payout },
    });
  } catch (err: any) {
    next(err);
  }
};

export const rejectPayoutHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const payoutId = String(req.params.payoutId || "");

    const payout = await rejectPayoutRequest(
      payoutId,
      String(userId),
      req.body.rejectionReason,
    );
    res.status(200).json({
      status: "success",
      message: "Payout request rejected and funds released to available balance",
      data: { payout },
    });
  } catch (err: any) {
    next(err);
  }
};

export const markPayoutPaidHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);
    const payoutId = String(req.params.payoutId || "");

    const payout = await markPayoutRequestPaid(
      payoutId,
      String(userId),
      req.body.transferReference,
      req.body.note,
    );
    res.status(200).json({
      status: "success",
      message: "Payout request marked as paid",
      data: { payout },
    });
  } catch (err: any) {
    next(err);
  }
};

export const listRidersUnsettledCodHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { page, limit } = parsePaginationQuery(req.query);
    const result = await listRidersUnsettledCod({ page, limit });
    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};

export const settleRiderCodHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const result = await settleRiderCodCash({
      riderId: req.body.riderId,
      orderIds: req.body.orderIds,
      actorId: String(userId),
      note: req.body.note,
    });
    res.status(200).json({
      status: "success",
      message: "COD cash settled successfully",
      data: result,
    });
  } catch (err: any) {
    next(err);
  }
};
