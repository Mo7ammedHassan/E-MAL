import { z } from "zod";

const RESERVED_FILTER_KEYS = new Set([
  "storeId",
  "shopId",
  "category",
  "search",
  "minPrice",
  "maxPrice",
  "sort",
  "page",
  "limit",
  "cursor",
]);

const SAFE_ATTRIBUTE_KEY_REGEX = /^[a-zA-Z0-9_-]{1,50}$/;

// Filter/query params with bounded attribute keys/values to prevent oversized pipelines.
export const filterProductsSchema = z
  .object({
    storeId: z.string().max(64).optional(),
    shopId: z.string().max(64).optional(),
    category: z.string().max(100).optional(),
    search: z.string().max(100, "Search query is too long").optional(),
    minPrice: z.coerce.number().min(0).optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    sort: z
      .enum(["price-asc", "price-desc", "newest", "best-selling"])
      .optional(),
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    cursor: z.string().trim().max(256, "Invalid pagination cursor").optional(),
  })
  .catchall(z.string().max(100, "Filter value is too long"))
  .refine((obj) => Object.keys(obj).length <= 20, {
    message: "Too many filter parameters",
  })
  .refine(
    (obj) =>
      Object.keys(obj).every(
        (key) =>
          RESERVED_FILTER_KEYS.has(key) || SAFE_ATTRIBUTE_KEY_REGEX.test(key),
      ),
    {
      message: "Invalid filter parameter key",
    },
  );
