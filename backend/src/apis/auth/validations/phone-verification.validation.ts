import { z } from "zod";

export const sendPhoneVerificationSchema = z.object({
  channel: z.enum(["sms", "whatsapp"]).optional().default("sms"),
});

export const verifyPhoneSchema = z.object({
  verifyCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be a 6-digit number"),
});

export type SendPhoneVerificationInput = z.infer<
  typeof sendPhoneVerificationSchema
>;
export type VerifyPhoneInput = z.infer<typeof verifyPhoneSchema>;
