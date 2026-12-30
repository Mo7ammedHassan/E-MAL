import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const paymentWebhookSchema = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required").max(128),
    orderId: z
      .string()
      .trim()
      .regex(OBJECT_ID_HEX_REGEX, "Invalid orderId")
      .optional(),
    providerOrderId: z.string().trim().min(1).max(128).optional(),
    transactionId: z.string().trim().min(1).max(128).optional(),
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
  })
  .refine((data) => Boolean(data.orderId || data.providerOrderId), {
    message: "Either orderId or providerOrderId is required",
    path: ["orderId"],
  });

export type PaymentWebhookInput = z.infer<typeof paymentWebhookSchema>;
