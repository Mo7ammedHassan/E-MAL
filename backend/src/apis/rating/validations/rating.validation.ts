import { z } from "zod";
import { RATING_TARGET_TYPES } from "../models/rating.model";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const createRatingSchema = z.object({
  targetType: z.enum(RATING_TARGET_TYPES),
  targetId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid targetId"),
  orderId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid orderId").optional(),
  rating: z
    .number()
    .int("Rating must be an integer")
    .min(1, "Rating must be at least 1")
    .max(5, "Rating cannot exceed 5"),
  comment: z.string().trim().max(1000, "Comment is too long").optional(),
});

export const updateRatingSchema = z
  .object({
    rating: z
      .number()
      .int("Rating must be an integer")
      .min(1, "Rating must be at least 1")
      .max(5, "Rating cannot exceed 5")
      .optional(),
    comment: z
      .string()
      .trim()
      .max(1000, "Comment is too long")
      .nullable()
      .optional(),
  })
  .refine((data) => data.rating !== undefined || data.comment !== undefined, {
    message: "Provide at least one field to update",
  });

export const ratingIdParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid rating id"),
});

export const ratingStoreParamsSchema = z.object({
  storeId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid storeId"),
});

export const ratingProductParamsSchema = z.object({
  productId: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid productId"),
});

export type CreateRatingInput = z.infer<typeof createRatingSchema>;
export type UpdateRatingInput = z.infer<typeof updateRatingSchema>;
