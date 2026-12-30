import { z } from "zod";
import {
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
} from "../models/report.model";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const createReportSchema = z.object({
  targetType: z.enum(REPORT_TARGET_TYPES),
  targetId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid targetId"),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(1000, "Details are too long").optional(),
});

export const reviewReportSchema = z.object({
  status: z.enum(["reviewing", "resolved", "dismissed"]),
  resolutionNote: z
    .string()
    .trim()
    .max(1000, "Resolution note is too long")
    .optional(),
});

export const reportIdParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid report id"),
});

export const listAdminReportsQuerySchema = z.object({
  status: z.enum(REPORT_STATUSES).optional(),
  targetType: z.enum(REPORT_TARGET_TYPES).optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type CreateReportInput = z.infer<typeof createReportSchema>;
export type ReviewReportInput = z.infer<typeof reviewReportSchema>;
export type ListAdminReportsQuery = z.infer<typeof listAdminReportsQuerySchema>;
