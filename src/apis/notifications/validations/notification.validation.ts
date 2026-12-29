import { z } from "zod";

const parseOptionalQueryInt = (value: unknown) => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    return Number(trimmed);
  }
  return value;
};

export const notificationIdParamsSchema = z.object({
  id: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid notification id"),
});

export const getNotificationsQuerySchema = z.object({
  page: z
    .preprocess(
      parseOptionalQueryInt,
      z.number().int().positive().max(10000, "Page is too large").optional(),
    )
    .default(1),
  limit: z
    .preprocess(
      parseOptionalQueryInt,
      z.number().int().positive().max(100, "Limit cannot exceed 100").optional(),
    )
    .default(20),
});
