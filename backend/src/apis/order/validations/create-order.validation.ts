import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const orderIdParamsSchema = z.object({
  orderId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid orderId"),
});

export const createOrderSchema = z.object({
  addressId: z.string().trim().regex(OBJECT_ID_HEX_REGEX, "Invalid addressId"),
  paymentMethod: z.enum(["cod", "online"]),
});

export const orderQuoteQuerySchema = z.object({
  addressId: z.string().trim().regex(OBJECT_ID_HEX_REGEX, "Invalid addressId"),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type OrderQuoteQueryInput = z.infer<typeof orderQuoteQuerySchema>;
