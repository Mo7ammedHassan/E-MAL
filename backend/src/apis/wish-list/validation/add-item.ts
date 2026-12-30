import z from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const addSchema = z.object({
  variantId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid variantId"),
});

export const wishListVariantParamsSchema = z.object({
  variantId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid variantId"),
});
