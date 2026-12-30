import { ObjectId } from "mongoose";
import Report from "../models/report.model";
import Store from "../../store/models/store.model";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import {
  CreateReportInput,
  ListAdminReportsQuery,
  ReviewReportInput,
} from "../validations/report.validation";

export const createReport = async (
  reporterId: ObjectId | string,
  body: CreateReportInput,
) => {
  const uid = toObjectId(String(reporterId), "reporterId");
  const tid = toObjectId(body.targetId, "targetId");

  if (body.targetType === "store") {
    const store: any = await Store.findOne({
      _id: tid,
      deletedAt: null,
    } as any)
      .select("_id ownerId")
      .lean();
    if (!store) {
      throw new AppError("Store not found", 404);
    }
    if (String(store.ownerId) === String(uid)) {
      throw new AppError("You cannot report your own store or product", 400);
    }
  } else {
    const product: any = await Product.findById(tid)
      .select("_id storeId")
      .lean();
    if (!product) {
      throw new AppError("Product not found", 404);
    }
    const store: any = await Store.findOne({
      _id: product.storeId,
      deletedAt: null,
    } as any)
      .select("_id ownerId")
      .lean();
    if (!store) {
      throw new AppError("Product not found", 404);
    }
    if (String(store.ownerId) === String(uid)) {
      throw new AppError("You cannot report your own store or product", 400);
    }
  }

  try {
    const report = await Report.create({
      reporterId: uid,
      targetType: body.targetType,
      targetId: tid,
      reason: body.reason,
      ...(body.details !== undefined ? { details: body.details } : {}),
      status: "pending",
    } as any);
    const plain: any = report.toObject();
    delete plain.__v;
    return plain;
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(
        "You already have an open report for this item",
        409,
      );
    }
    throw err;
  }
};

export const listMyReports = async (
  reporterId: ObjectId | string,
  pagination?: PaginationInput,
) => {
  const uid = toObjectId(String(reporterId), "reporterId");
  const { page, limit, skip } = resolvePagination(pagination);

  const [reports, total] = await Promise.all([
    Report.find({ reporterId: uid } as any)
      .select(
        "targetType targetId reason details status resolutionNote reviewedAt createdAt updatedAt",
      )
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Report.countDocuments({ reporterId: uid } as any),
  ]);

  return {
    reports,
    ...buildPaginationMeta(total, page, limit),
  };
};

export const listAdminReports = async (query: ListAdminReportsQuery) => {
  const { page, limit, skip } = resolvePagination(query);

  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.targetType) filter.targetType = query.targetType;

  const [reports, total] = await Promise.all([
    Report.find(filter as any)
      .populate("reporterId", "name email")
      .populate("reviewedBy", "name email")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Report.countDocuments(filter as any),
  ]);

  return {
    reports,
    ...buildPaginationMeta(total, page, limit),
  };
};

export const reviewReport = async (
  reportId: string,
  adminId: ObjectId | string,
  body: ReviewReportInput,
) => {
  const rid = toObjectId(reportId, "reportId");
  const aid = toObjectId(String(adminId), "adminId");

  const updateFields: Record<string, unknown> = {
    status: body.status,
    reviewedBy: aid,
    reviewedAt: new Date(),
  };
  if (body.resolutionNote !== undefined) {
    updateFields.resolutionNote = body.resolutionNote;
  }

  const updated = await Report.findOneAndUpdate(
    {
      _id: rid,
      status: { $in: ["pending", "reviewing"] },
    } as any,
    { $set: updateFields },
    { returnDocument: "after" },
  )
    .populate("reporterId", "name email")
    .populate("reviewedBy", "name email")
    .lean();

  if (!updated) {
    const existing = await Report.findById(rid).select("status").lean();
    if (!existing) {
      throw new AppError("Report not found", 404);
    }
    throw new AppError(
      `Report is already closed with status '${existing.status}'`,
      409,
    );
  }

  return updated;
};
