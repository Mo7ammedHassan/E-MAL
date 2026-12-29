import { z } from "zod";
import AppError from "../../../utils/app-error";
import {
  PAYOUT_METHOD_TYPES,
  PayoutMethodType,
} from "../models/payout-method.model";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const EGYPTIAN_MOBILE_REGEX = /^01[0125]\d{8}$/;
const BANK_REFERENCE_REGEX = /^[A-Z0-9]{8,34}$/;

export const normalizeAndValidateAccountReference = (
  type: PayoutMethodType,
  rawReference: string,
): string => {
  const compact = String(rawReference || "")
    .trim()
    .replace(/[\s-]+/g, "");

  if (type === "BANK") {
    const normalized = compact.toUpperCase();
    if (!BANK_REFERENCE_REGEX.test(normalized)) {
      throw new AppError(
        "Bank account/IBAN reference must be 8 to 34 alphanumeric characters",
        400,
      );
    }
    return normalized;
  }

  if (!EGYPTIAN_MOBILE_REGEX.test(compact)) {
    throw new AppError(
      `${type} wallet number must be a valid 11-digit Egyptian mobile number (010/011/012/015)`,
      400,
    );
  }
  return compact;
};

export const payoutMethodParamsSchema = z.object({
  storeId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid storeId"),
  methodId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid methodId"),
});

export const payoutIdParamsSchema = z.object({
  payoutId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid payoutId"),
});

export const createPayoutMethodSchema = z
  .object({
    type: z.enum(PAYOUT_METHOD_TYPES),
    accountName: z
      .string()
      .trim()
      .min(2, "Account name is required")
      .max(100, "Account name is too long"),
    accountReference: z
      .string()
      .trim()
      .min(1, "Account reference is required")
      .max(64, "Account reference is too long"),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const compact = data.accountReference.replace(/[\s-]+/g, "");
    if (data.type === "BANK") {
      if (!BANK_REFERENCE_REGEX.test(compact.toUpperCase())) {
        ctx.addIssue({
          code: "custom",
          path: ["accountReference"],
          message:
            "Bank account/IBAN reference must be 8 to 34 alphanumeric characters",
        });
      }
    } else if (!EGYPTIAN_MOBILE_REGEX.test(compact)) {
      ctx.addIssue({
        code: "custom",
        path: ["accountReference"],
        message: `${data.type} wallet number must be a valid 11-digit Egyptian mobile number`,
      });
    }
  });

export const updatePayoutMethodSchema = z
  .object({
    accountName: z
      .string()
      .trim()
      .min(2, "Account name is required")
      .max(100, "Account name is too long")
      .optional(),
    accountReference: z
      .string()
      .trim()
      .min(1, "Account reference is required")
      .max(64, "Account reference is too long")
      .optional(),
    isDefault: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const createPayoutRequestSchema = z
  .object({
    payoutMethodId: z
      .string()
      .trim()
      .regex(OBJECT_ID_HEX_REGEX, "Invalid payoutMethodId"),
    amount: z
      .number()
      .finite("Amount must be a finite number")
      .min(1, "Minimum payout amount is 1 EGP")
      .max(1000000, "Amount exceeds single payout limit")
      .refine(
        (val) => Math.abs(Math.round(val * 100) - val * 100) < 1e-6,
        "Amount can have at most 2 decimal places",
      ),
    note: z.string().trim().max(500, "Note is too long").optional(),
  })
  .strict();

export const rejectPayoutSchema = z
  .object({
    rejectionReason: z
      .string()
      .trim()
      .min(3, "Rejection reason is required")
      .max(500, "Rejection reason is too long"),
  })
  .strict();

export const payPayoutSchema = z
  .object({
    transferReference: z
      .string()
      .trim()
      .min(3, "Transfer reference is required")
      .max(120, "Transfer reference is too long"),
    note: z.string().trim().max(500, "Note is too long").optional(),
  })
  .strict();

export const settleCodSchema = z
  .object({
    riderId: z.string().trim().regex(OBJECT_ID_HEX_REGEX, "Invalid riderId"),
    orderIds: z
      .array(z.string().trim().regex(OBJECT_ID_HEX_REGEX, "Invalid orderId"))
      .min(1, "orderIds must contain at least 1 order")
      .max(50, "Cannot settle more than 50 orders at once")
      .optional(),
    note: z.string().trim().max(500, "Note is too long").optional(),
  })
  .strict();

export type CreatePayoutMethodInput = z.infer<typeof createPayoutMethodSchema>;
export type UpdatePayoutMethodInput = z.infer<typeof updatePayoutMethodSchema>;
export type CreatePayoutRequestInput = z.infer<
  typeof createPayoutRequestSchema
>;
