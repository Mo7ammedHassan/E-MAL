import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const MAX_CART_ITEM_QUANTITY = 99;

export const cartVariantParamsSchema = z.object({
  variantId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid variantId"),
});

export const addCartItemSchema = z.object({
  variantId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid variantId"),
  quantity: z.number().int().min(1).max(MAX_CART_ITEM_QUANTITY).optional(),
});

export const decreaseCartItemSchema = z.object({
  quantity: z.number().int().min(1).max(MAX_CART_ITEM_QUANTITY).optional(),
});
