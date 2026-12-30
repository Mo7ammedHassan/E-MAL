import { z } from "zod";

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_PAGE = 10000;
export const MAX_LIMIT = 100;

export const parseOptionalQueryInt = (value: unknown) => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    if (!/^\d+$/.test(trimmed)) return Number.NaN;
    return Number(trimmed);
  }
  return value;
};

export const paginationQuerySchema = z.object({
  page: z
    .preprocess(
      parseOptionalQueryInt,
      z
        .number()
        .int()
        .positive()
        .max(MAX_PAGE, `Page cannot exceed ${MAX_PAGE}`)
        .optional(),
    )
    .default(DEFAULT_PAGE),
  limit: z
    .preprocess(
      parseOptionalQueryInt,
      z
        .number()
        .int()
        .positive()
        .max(MAX_LIMIT, `Limit cannot exceed ${MAX_LIMIT}`)
        .optional(),
    )
    .default(DEFAULT_LIMIT),
});

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginationInput {
  page?: number;
  limit?: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const parsePaginationQuery = (query: unknown): PaginationParams => {
  const { page, limit } = paginationQuerySchema.parse(query ?? {});
  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
};

export const resolvePagination = (
  pagination?: PaginationInput,
): PaginationParams => {
  return parsePaginationQuery(pagination ?? {});
};

export const buildPaginationMeta = (
  total: number,
  page: number,
  limit: number,
): PaginationMeta => ({
  page,
  limit,
  total,
  totalPages: total === 0 ? 0 : Math.ceil(total / limit),
});
