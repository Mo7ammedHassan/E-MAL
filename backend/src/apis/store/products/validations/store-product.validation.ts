import { z } from "zod";
import { safeHttpUrlSchema } from "../../../../utils/url-validation.util";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

const parseOptionalBooleanQuery = (value: unknown) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "") return undefined;
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return value;
};

const attributeSchema = z.object({
  name: z.string().min(1),
  value: z.string().min(1),
});

const variantShape = {
  sku: z.string().trim().min(1),
  price: z.number().min(0),
  salePrice: z.number().min(0).optional(),
  saleStartAt: z.coerce.date().optional(),
  saleEndAt: z.coerce.date().optional(),
  stock: z
    .number()
    .int("Stock must be an integer")
    .min(0, "Stock cannot be negative")
    .optional(),
  trackInventory: z.boolean().optional(),
  imageUrl: safeHttpUrlSchema("imageUrl", 1000).optional(),
  images: z
    .array(safeHttpUrlSchema("image URL", 1000))
    .max(20, "A variant can have at most 20 images")
    .optional(),
  isDefault: z.boolean().optional(),
  attributes: z
    .array(attributeSchema)
    .max(30, "A variant can have at most 30 attributes")
    .optional(),
};

function variantRefinement(variant: any, ctx: z.RefinementCtx) {
  if (variant.salePrice !== undefined && variant.salePrice >= variant.price) {
    ctx.addIssue({
      code: "custom",
      path: ["salePrice"],
      message: "salePrice must be less than price",
    });
  }

  const hasWindow =
    variant.saleStartAt !== undefined || variant.saleEndAt !== undefined;

  if (variant.salePrice === undefined && hasWindow) {
    ctx.addIssue({
      code: "custom",
      path: ["salePrice"],
      message: "salePrice is required when saleStartAt/saleEndAt is provided",
    });
  }

  if (variant.salePrice !== undefined) {
    if (!variant.saleStartAt || !variant.saleEndAt) {
      ctx.addIssue({
        code: "custom",
        path: ["saleStartAt"],
        message:
          "saleStartAt and saleEndAt are required when salePrice is set",
      });
    } else if (variant.saleStartAt >= variant.saleEndAt) {
      ctx.addIssue({
        code: "custom",
        path: ["saleEndAt"],
        message: "saleEndAt must be after saleStartAt",
      });
    }
  }
}

export const storeProductVariantSchema = z
  .object({
    ...variantShape,
    _id: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid variant _id").optional(),
  })
  .superRefine(variantRefinement);

export const createStoreProductVariantSchema = z
  .object({ ...variantShape })
  .superRefine(variantRefinement);

export const createStoreProductSchema = z.object({
  name: z.string().trim().min(1),
  slug: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  brand: z.string().optional(),
  categoryId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid categoryId"),
  categoryIds: z
    .array(z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid categoryId"))
    .max(5, "A product can belong to at most 5 categories")
    .optional(),
  basePrice: z.number().min(0).optional(),
  variants: z
    .array(createStoreProductVariantSchema)
    .min(1)
    .max(50, "A product can have at most 50 variants"),
  defaultVariantId: z.string().optional(),
  images: z
    .array(safeHttpUrlSchema("image URL", 1000))
    .max(20, "A product can have at most 20 images")
    .optional(),
  tags: z.array(z.string()).max(30, "A product can have at most 30 tags").optional(),
});

export const updateStoreProductSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  brand: z.string().optional(),
  categoryId: z
    .string()
    .regex(OBJECT_ID_HEX_REGEX, "Invalid categoryId")
    .optional(),
  categoryIds: z
    .array(z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid categoryId"))
    .max(5, "A product can belong to at most 5 categories")
    .optional(),
  basePrice: z.number().min(0).optional(),
  variants: z
    .array(storeProductVariantSchema)
    .max(50, "A product can have at most 50 variants")
    .optional(),
  addVariant: createStoreProductVariantSchema.optional(),
  defaultVariantId: z.string().optional(),
  images: z
    .array(safeHttpUrlSchema("image URL", 1000))
    .max(20, "A product can have at most 20 images")
    .optional(),
  tags: z.array(z.string()).max(30, "A product can have at most 30 tags").optional(),
  isActive: z.boolean().optional(),
});

export const storeIdParamsSchema = z.object({
  storeId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid storeId"),
});

export const storeProductParamsSchema = z.object({
  storeId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid storeId"),
  productId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid productId"),
});

export const storeProductsQuerySchema = z.object({
  search: z.string().max(100, "Search query is too long").optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  isActive: z.preprocess(
    parseOptionalBooleanQuery,
    z.boolean().optional(),
  ),
});

export type CreateStoreProductInput = z.infer<typeof createStoreProductSchema>;
export type UpdateStoreProductInput = z.infer<typeof updateStoreProductSchema>;
