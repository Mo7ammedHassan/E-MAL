import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const paymentWebhookSchema = z.object({
  eventId: z.string().trim().min(1, "eventId is required").max(128),
  orderId: z.string().trim().regex(OBJECT_ID_HEX_REGEX, "Invalid orderId"),
  event: z.enum([
    "payment.succeeded",
    "payment.failed",
    "payment.refunded",
  ]),
  amount: z
    .number()
    .finite()
    .positive("Amount must be positive")
    .refine((val) => Math.abs(val * 100 - Math.round(val * 100)) < 1e-6, {
      message: "Amount can have at most 2 decimal places",
    }),
  currency: z.literal("EGP"),
});

export type PaymentWebhookInput = z.infer<typeof paymentWebhookSchema>;
