import mongoose from "mongoose";
import { Product } from "../model/products-and-variants.model";
import Category from "../../category/models/category.model";
import Store from "../../store/models/store.model";
import AppError from "../../../utils/app-error";
import { escapeRegex } from "../../../utils/escape-regex.util";
import {
  isVariantSaleActive,
  resolveVariantPrice,
} from "./resolve-variant-price.util";
import { decorateProductPricing } from "../../store/products/services/shared/decorate-product-pricing.util";
import { mapProductResponse } from "../../../utils/response-mappers";

type SortOption = "price-asc" | "price-desc" | "newest" | "best-selling";

interface ListParams {
  storeId?: string;
  shopId?: string;
  category?: string;
  search?: string;
  minPrice?: number;
  maxPrice?: number;
  color?: string;
  size?: string;
  sort?: SortOption;
  page?: number;
  limit?: number;
  [key: string]: unknown;
}

interface AttributeFilter {
  name: string;
  values: string[];
}

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const MAX_ATTRIBUTE_FILTERS = 10;
const MAX_VALUES_PER_ATTRIBUTE = 10;

const RESERVED_QUERY_KEYS = new Set([
  "page",
  "limit",
  "minPrice",
  "maxPrice",
  "sort",
  "storeId",
  "shopId",
  "category",
  "search",
  "color",
  "size",
]);

const normalizePositiveInt = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
};

const collectAttributeFilters = (params: ListParams): AttributeFilter[] => {
  const bag = new Map<string, Set<string>>();

  const append = (name: string, raw: unknown) => {
    if (raw === undefined || raw === null) return;
    if (!bag.has(name) && bag.size >= MAX_ATTRIBUTE_FILTERS) return;

    const values = String(raw)
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, MAX_VALUES_PER_ATTRIBUTE);
    if (values.length === 0) return;

    if (!bag.has(name)) {
      bag.set(name, new Set());
    }
    const current = bag.get(name)!;
    for (const value of values) {
      if (current.size >= MAX_VALUES_PER_ATTRIBUTE) break;
      current.add(value);
    }
  };

  append("color", params.color);
  append("size", params.size);

  Object.entries(params).forEach(([key, value]) => {
    if (RESERVED_QUERY_KEYS.has(key)) return;
    append(key, value);
  });

  return Array.from(bag.entries()).map(([name, valueSet]) => ({
    name,
    values: Array.from(valueSet.values()),
  }));
};

const buildEffectivePriceExpr = (now: Date) => ({
  $cond: [
    {
      $and: [
        { $isNumber: "$$v.salePrice" },
        { $gt: ["$$v.price", "$$v.salePrice"] },
        { $eq: [{ $type: "$$v.saleStartAt" }, "date"] },
        { $eq: [{ $type: "$$v.saleEndAt" }, "date"] },
        { $lt: ["$$v.saleStartAt", "$$v.saleEndAt"] },
        { $lte: ["$$v.saleStartAt", now] },
        { $gte: ["$$v.saleEndAt", now] },
      ],
    },
    "$$v.salePrice",
    "$$v.price",
  ],
});

export const listProducts = async (params: ListParams) => {
  const page = normalizePositiveInt(params.page, 1);
  const limit = Math.min(100, normalizePositiveInt(params.limit, 24));
  const skip = (page - 1) * limit;

  const storeId =
    typeof params.storeId === "string" ? params.storeId : params.shopId;
  const category =
    typeof params.category === "string" ? params.category : undefined;
  const search =
    typeof params.search === "string" ? params.search.trim().slice(0, 100) : undefined;
  const sort = params.sort;
  const minPrice =
    params.minPrice !== undefined ? Number(params.minPrice) : undefined;
  const maxPrice =
    params.maxPrice !== undefined ? Number(params.maxPrice) : undefined;

  if (minPrice !== undefined && Number.isNaN(minPrice)) {
    throw new AppError("minPrice must be a valid number", 400);
  }
  if (maxPrice !== undefined && Number.isNaN(maxPrice)) {
    throw new AppError("maxPrice must be a valid number", 400);
  }
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new AppError("minPrice cannot be greater than maxPrice", 400);
  }

  const baseMatch: Record<string, unknown> = { isActive: true };

  // Require active, non-deleted parent store(s).
  if (storeId) {
    if (!OBJECT_ID_HEX_REGEX.test(storeId)) {
      throw new AppError("Invalid storeId", 400);
    }
    const sid = new mongoose.Types.ObjectId(storeId);
    const activeStore = await Store.exists({
      _id: sid,
      isActive: true,
      deletedAt: null,
    } as any);
    if (!activeStore) {
      return { products: [], total: 0, page, limit };
    }
    baseMatch.storeId = sid;
  } else {
    const activeStores = await Store.find({
      isActive: true,
      deletedAt: null,
    } as any)
      .select("_id")
      .lean();
    if (activeStores.length === 0) {
      return { products: [], total: 0, page, limit };
    }
    baseMatch.storeId = {
      $in: activeStores.map((s: any) => s._id),
    };
  }

  const andClauses: Record<string, unknown>[] = [];
  if (category) {
    let targetCategoryId: any = null;
    if (OBJECT_ID_HEX_REGEX.test(category)) {
      targetCategoryId = new mongoose.Types.ObjectId(category);
    } else {
      const categoryDoc = await Category.findOne({ slug: category })
        .select("_id")
        .lean();
      if (categoryDoc) {
        targetCategoryId = categoryDoc._id;
      } else {
        return { products: [], total: 0, page, limit };
      }
    }
    andClauses.push({
      $or: [
        { categoryId: targetCategoryId },
        { categoryIds: targetCategoryId },
      ],
    });
  }

  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    andClauses.push({ $or: [{ name: regex }, { description: regex }] });
  }

  if (andClauses.length === 1) {
    Object.assign(baseMatch, andClauses[0]);
  } else if (andClauses.length > 1) {
    baseMatch.$and = andClauses;
  }

  const now = new Date();
  const effectivePriceExpr = buildEffectivePriceExpr(now);

  const attributeFilters = collectAttributeFilters(params);
  const variantConditions: Record<string, unknown>[] = [];

  if (minPrice !== undefined) {
    variantConditions.push({ $gte: ["$$v.effectivePrice", minPrice] });
  }

  if (maxPrice !== undefined) {
    variantConditions.push({ $lte: ["$$v.effectivePrice", maxPrice] });
  }

  attributeFilters.forEach((attribute) => {
    variantConditions.push({
      $gt: [
        {
          $size: {
            $filter: {
              input: "$$v.attributes",
              as: "a",
              cond: {
                $and: [
                  { $eq: ["$$a.name", attribute.name] },
                  { $in: ["$$a.value", attribute.values] },
                ],
              },
            },
          },
        },
        0,
      ],
    });
  });

  const variantCondition =
    variantConditions.length === 0
      ? true
      : variantConditions.length === 1
        ? variantConditions[0]
        : { $and: variantConditions };

  const pipeline: any[] = [
    { $match: baseMatch },
    {
      $addFields: {
        variantsWithEffectivePrice: {
          $map: {
            input: "$variants",
            as: "v",
            in: {
              $mergeObjects: [
                "$$v",
                { effectivePrice: effectivePriceExpr },
              ],
            },
          },
        },
      },
    },
    {
      $addFields: {
        matchedVariants: {
          $filter: {
            input: "$variantsWithEffectivePrice",
            as: "v",
            cond: variantCondition,
          },
        },
      },
    },
    {
      $match: {
        $expr: { $gt: [{ $size: "$matchedVariants" }, 0] },
      },
    },
    {
      $addFields: {
        mainVariant: {
          $let: {
            vars: {
              byDefaultId: {
                $first: {
                  $filter: {
                    input: "$matchedVariants",
                    as: "v",
                    cond: { $eq: ["$$v._id", "$defaultVariantId"] },
                  },
                },
              },
              byIsDefault: {
                $first: {
                  $filter: {
                    input: "$matchedVariants",
                    as: "v",
                    cond: { $eq: ["$$v.isDefault", true] },
                  },
                },
              },
            },
            in: {
              $ifNull: [
                "$$byDefaultId",
                {
                  $ifNull: [
                    "$$byIsDefault",
                    { $arrayElemAt: ["$matchedVariants", 0] },
                  ],
                },
              ],
            },
          },
        },
        matchedCount: { $size: "$matchedVariants" },
      },
    },
  ];

  // Sort using indexed fields / computed effectivePrice (no O(Products x Orders) $lookup).
  const sortStage: Record<string, 1 | -1> = {};
  if (sort === "price-asc") {
    sortStage["mainVariant.effectivePrice"] = 1;
  } else if (sort === "price-desc") {
    sortStage["mainVariant.effectivePrice"] = -1;
  } else if (sort === "best-selling") {
    sortStage.salesCount = -1;
    sortStage.createdAt = -1;
  } else {
    sortStage.createdAt = -1;
  }

  pipeline.push(
    { $sort: sortStage },
    {
      $facet: {
        data: [
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              name: 1,
              slug: 1,
              description: 1,
              brand: 1,
              images: 1,
              categoryId: 1,
              categoryIds: 1,
              storeId: 1,
              createdAt: 1,
              updatedAt: 1,
              salesCount: 1,
              averageRating: 1,
              ratingsCount: 1,
              matchedCount: 1,
              mainVariant: 1,
            },
          },
        ],
        total: [{ $count: "count" }],
      },
    },
  );

  const aggregateResult = await Product.aggregate(pipeline);
  const firstResult = aggregateResult[0] || { data: [], total: [] };
  const products = (firstResult.data || []).map((product: any) => {
    if (!product.mainVariant) {
      return { ...product, mainVariant: null };
    }
    const { effectivePrice: _effectivePrice, ...variantWithoutInternal } =
      product.mainVariant;
    return {
      ...product,
      mainVariant: {
        ...variantWithoutInternal,
        isSaleActive: isVariantSaleActive(product.mainVariant, now),
        currentPrice: resolveVariantPrice(product.mainVariant, now),
      },
    };
  });

  const categoryIds = new Set<string>();
  const storeIds = new Set<string>();
  products.forEach((product: any) => {
    if (product.categoryId) categoryIds.add(String(product.categoryId));
    if (Array.isArray(product.categoryIds)) {
      product.categoryIds.forEach((cid: any) => {
        if (cid) categoryIds.add(String(cid));
      });
    }
    if (product.storeId) storeIds.add(String(product.storeId));
  });

  const [categoryDocs, storeDocs] = await Promise.all([
    categoryIds.size
      ? Category.find({ _id: { $in: Array.from(categoryIds) } } as any)
          .select("name slug")
          .lean()
      : [],
    storeIds.size
      ? Store.find({ _id: { $in: Array.from(storeIds) } } as any)
          .select("name logo floor")
          .lean()
      : [],
  ]);

  const categoryMap = new Map(
    categoryDocs.map((category: any) => [String(category._id), category]),
  );
  const storeMap = new Map(
    storeDocs.map((store: any) => [String(store._id), store]),
  );

  const mappedProducts = products.map((product: any) => {
    const resolvedCategoryIds = Array.isArray(product.categoryIds) && product.categoryIds.length > 0
      ? product.categoryIds
          .map((cid: any) => categoryMap.get(String(cid)))
          .filter(Boolean)
      : product.categoryId && categoryMap.get(String(product.categoryId))
        ? [categoryMap.get(String(product.categoryId))]
        : [];
    return mapProductResponse({
      ...product,
      categoryId: categoryMap.get(String(product.categoryId)) || null,
      categoryIds: resolvedCategoryIds,
      storeId: storeMap.get(String(product.storeId)) || null,
    });
  });

  return {
    products: mappedProducts,
    total: firstResult.total?.[0]?.count || 0,
    page,
    limit,
  };
};

export const getProductBySlug = async (slug: string, storeId?: string) => {
  if (!slug) {
    throw new AppError("Missing slug", 400);
  }

  const filter: Record<string, unknown> = {
    slug: slug.toLowerCase(),
    isActive: true,
  };

  if (storeId) {
    if (!OBJECT_ID_HEX_REGEX.test(storeId)) {
      throw new AppError("Invalid storeId", 400);
    }
    const sid = new mongoose.Types.ObjectId(storeId);
    const activeStore = await Store.exists({
      _id: sid,
      isActive: true,
      deletedAt: null,
    } as any);
    if (!activeStore) {
      throw new AppError("Product not found", 404);
    }
    filter.storeId = sid;
  } else {
    const activeStores = await Store.find({
      isActive: true,
      deletedAt: null,
    } as any)
      .select("_id")
      .lean();
    if (activeStores.length === 0) {
      throw new AppError("Product not found", 404);
    }
    filter.storeId = { $in: activeStores.map((s: any) => s._id) };
  }

  const products = await Product.find(filter)
    .populate("categoryId", "name slug")
    .populate("categoryIds", "name slug")
    .populate("storeId", "name logo floor")
    .limit(storeId ? 1 : 2)
    .lean();

  if (products.length === 0) {
    throw new AppError("Product not found", 404);
  }

  if (!storeId && products.length > 1) {
    throw new AppError(
      "More than one product matches this slug. Pass shopId/storeId to disambiguate.",
      400,
    );
  }

  return mapProductResponse(decorateProductPricing(products[0]));
};
