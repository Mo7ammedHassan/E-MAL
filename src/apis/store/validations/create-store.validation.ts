import mongoose from "mongoose";
import z from "zod";

export const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
export const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const isValidObjectIdHex = (val: string) => OBJECT_ID_HEX_REGEX.test(val);

export const createStoreSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Store name is required")
    .max(100, "Store name is too long"),

  email: z
    .email({ message: "Invalid email format" })
    .max(254, "Email is too long")
    .transform((v) => v.trim().toLowerCase()),

  categoryName: z
    .string()
    .trim()
    .min(1, "Category name is required")
    .max(100, "Category name is too long")
    .optional(),

  categoryId: z
    .string()
    .refine(isValidObjectIdHex, "Invalid category ID")
    .optional()
    .transform((val) => (val ? new mongoose.Types.ObjectId(val) : undefined)),

  authorizedBrand: z
    .string()
    .trim()
    .min(1, "Authorized brand is required")
    .max(100, "Authorized brand is too long")
    .optional(),

  floor: z
    .string()
    .trim()
    .min(1, "Floor cannot be empty")
    .max(30, "Floor is too long")
    .optional(),

  commissionRate: z
    .number()
    .min(0, "Commission rate cannot be negative")
    .max(1, "Commission rate cannot exceed 1")
    .optional(),

  logo: z
    .string()
    .trim()
    .min(1, "Invalid logo")
    .max(500, "Invalid logo")
    .optional(),

  openingTime: z
    .string()
    .trim()
    .regex(TIME_HH_MM_REGEX, "Time must be in HH:MM format")
    .optional(),

  closingTime: z
    .string()
    .trim()
    .regex(TIME_HH_MM_REGEX, "Time must be in HH:MM format")
    .optional(),
}).refine(
  (data) => Boolean(data.categoryId) !== Boolean(data.categoryName),
  {
    message: "Please provide either categoryId or categoryName",
    path: ["categoryId"],
  },
);

export const updateStoreSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Store name is required")
      .max(100, "Store name is too long")
      .optional(),

    categoryId: z
      .string()
      .refine(isValidObjectIdHex, "Invalid category ID")
      .optional()
      .transform((val) => (val ? new mongoose.Types.ObjectId(val) : undefined)),

    authorizedBrand: z
      .string()
      .trim()
      .min(1, "Authorized brand is required")
      .max(100, "Authorized brand is too long")
      .optional(),

    floor: z
      .string()
      .trim()
      .min(1, "Floor cannot be empty")
      .max(30, "Floor is too long")
      .optional(),

    commissionRate: z
      .number()
      .min(0, "Commission rate cannot be negative")
      .max(1, "Commission rate cannot exceed 1")
      .nullable()
      .optional(),

    logo: z
      .string()
      .trim()
      .min(1, "Invalid logo")
      .max(500, "Invalid logo")
      .optional(),

    openingTime: z
      .string()
      .trim()
      .regex(TIME_HH_MM_REGEX, "Time must be in HH:MM format")
      .optional(),

    closingTime: z
      .string()
      .trim()
      .regex(TIME_HH_MM_REGEX, "Time must be in HH:MM format")
      .optional(),

    isActive: z.boolean().optional(),
  })
  .strict();

export const storeCategoryParamsSchema = z.object({
  categoryId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid categoryId"),
});

export const storeIdParamSchema = z.object({
  storeId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid storeId"),
});

export const storeOrderParamsSchema = z.object({
  storeId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid storeId"),
  orderId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid orderId"),
});
