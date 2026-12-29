import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const assignDeliverySchema = z.object({
  riderId: z
    .string()
    .trim()
    .regex(OBJECT_ID_HEX_REGEX, "Invalid riderId")
    .optional(),
});

export const reassignDeliverySchema = z.object({
  riderId: z
    .string()
    .trim()
    .regex(OBJECT_ID_HEX_REGEX, "Invalid riderId")
    .nullable(),
});

export const deliverDeliverySchema = z
  .object({
    confirmationCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Confirmation code must be a 6-digit number")
      .optional(),
    codCashReceived: z.boolean().optional(),
    proofPhotoUrl: z
      .string()
      .trim()
      .max(500, "Proof photo URL is too long")
      .refine((val) => {
        try {
          const parsed = new URL(val);
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      }, "proofPhotoUrl must be a valid http(s) URL")
      .optional(),
    adminOverrideReason: z
      .string()
      .trim()
      .min(5, "Admin override reason must be at least 5 characters")
      .max(300, "Admin override reason is too long")
      .optional(),
  })
  .strict();

export const refundOrderSchema = z
  .object({
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();

export type AssignDeliveryInput = z.infer<typeof assignDeliverySchema>;
export type ReassignDeliveryInput = z.infer<typeof reassignDeliverySchema>;
export type DeliverDeliveryInput = z.infer<typeof deliverDeliverySchema>;
export type RefundOrderInput = z.infer<typeof refundOrderSchema>;
