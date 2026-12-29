import { z } from "zod";
import mongoose from "mongoose";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const isValidObjectIdHex = (id: string) => OBJECT_ID_HEX_REGEX.test(id);

export const categoryIdParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid category ID"),
});

/**
 * Create Category validation schema
 */
export const createCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Category name is required")
    .max(100, "Category name is too long"),

  parentId: z
    .string()
    .refine(isValidObjectIdHex, "Invalid parent category ID")
    .optional()
    .transform((val) => (val ? new mongoose.Types.ObjectId(val) : undefined)),

  commissionRate: z
    .number()
    .min(0, "Commission rate cannot be negative")
    .max(1, "Commission rate cannot exceed 1")
    .optional(),
});

export type CreateCategorySchema = z.infer<typeof createCategorySchema>;

/**
 * Update Category validation schema
 */
export const updateCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Category name is required")
    .max(100, "Category name is too long")
    .optional(),

  parentId: z
    .string()
    .refine(isValidObjectIdHex, "Invalid parent category ID")
    .optional()
    .transform((val) => (val ? new mongoose.Types.ObjectId(val) : undefined)),

  commissionRate: z
    .number()
    .min(0, "Commission rate cannot be negative")
    .max(1, "Commission rate cannot exceed 1")
    .nullable()
    .optional(),
});

export type UpdateCategorySchema = z.infer<typeof updateCategorySchema>;

/**
 * Replace Category validation schema
 */
export const replaceCategorySchema = z.object({
  replacementCategoryId: z
    .string()
    .refine(isValidObjectIdHex, "Invalid replacement category ID"),

  reason: z.string().trim().max(500, "Reason is too long").optional(),
});

export type ReplaceCategorySchema = z.infer<typeof replaceCategorySchema>;
