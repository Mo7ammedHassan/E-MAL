import cacheService from "./cache.service";

export const CACHE_NS = {
  CATEGORIES: "categories",
  STORES: "stores",
  PRODUCTS: "products",
  AUTH_USER: "auth_user",
  DASHBOARD: "dashboard",
} as const;

const canonicalize = (value: unknown): unknown => {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = canonicalize(v);
    }
  }
  return sorted;
};

export const stableCacheKey = (input: unknown): string => {
  if (typeof input === "string") return input;
  return JSON.stringify(canonicalize(input));
};

export const invalidateCategoryCache = async (): Promise<void> => {
  await Promise.all([
    cacheService.invalidateNamespace(CACHE_NS.CATEGORIES),
    cacheService.invalidateNamespace(CACHE_NS.STORES),
    cacheService.invalidateNamespace(CACHE_NS.PRODUCTS),
  ]);
};

export const invalidateStoreDashboardCache = async (
  storeId: unknown,
): Promise<void> => {
  if (!storeId) return;
  await cacheService.invalidateNamespace(
    `${CACHE_NS.DASHBOARD}:${String(storeId)}`,
  );
};

export const invalidateStoreCache = async (
  storeId?: unknown,
): Promise<void> => {
  const tasks: Promise<void>[] = [
    cacheService.invalidateNamespace(CACHE_NS.STORES),
    cacheService.invalidateNamespace(CACHE_NS.PRODUCTS),
  ];
  if (storeId) {
    tasks.push(invalidateStoreDashboardCache(storeId));
  }
  await Promise.all(tasks);
};

export const invalidateProductCache = async (
  storeId?: unknown,
): Promise<void> => {
  const tasks: Promise<void>[] = [
    cacheService.invalidateNamespace(CACHE_NS.PRODUCTS),
  ];
  if (storeId) {
    tasks.push(invalidateStoreDashboardCache(storeId));
  }
  await Promise.all(tasks);
};

export const invalidateAuthUserCache = async (
  userId: unknown,
): Promise<void> => {
  if (!userId) return;
  await cacheService.del(CACHE_NS.AUTH_USER, String(userId).toLowerCase(), {
    versioned: false,
  });
};

export const invalidateAllAuthUsersCache = async (): Promise<void> => {
  await cacheService.invalidateNamespace(CACHE_NS.AUTH_USER);
};
