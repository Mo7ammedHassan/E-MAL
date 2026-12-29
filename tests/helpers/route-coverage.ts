import { expect } from "vitest";
import { API_ROUTERS } from "../../src/app";
import {
  discoverExpressRoutes,
  type DiscoveredRoute,
} from "../../src/scripts/generate-openapi";

export const ALL_API_TAGS = [
  "Health",
  "Auth",
  "User",
  "Categories",
  "Products",
  "Addresses",
  "Cart",
  "Wishlist",
  "Notifications",
  "Ratings",
  "Reports",
  "Wallets",
  "Accounting",
  "Orders",
  "Delivery",
  "Payments",
  "Store",
] as const;

export type CoverageKind = "success" | "failure" | "auth" | "validation";

export const routeKeyOf = (route: Pick<DiscoveredRoute, "method" | "path">) =>
  `${route.method.toUpperCase()} ${route.path}`;

const isAuthRequiredRoute = (route: DiscoveredRoute): boolean => {
  const key = routeKeyOf(route);
  if (key === "GET /health" || key === "GET /ready") return false;
  if (key === "POST /payments/webhook") return true; // HMAC signature auth
  if (
    key === "POST /auth/send-phone-verification" ||
    key === "PATCH /auth/phone-verification" ||
    key === "POST /auth/guest/merge" ||
    key === "POST /auth/refresh"
  ) {
    return true;
  }
  if (route.prefix === "/auth") return false;
  if (
    key === "GET /ratings/store/{storeId}" ||
    key === "GET /ratings/product/{productId}"
  ) {
    return false;
  }
  if (route.prefix === "/products" && route.method === "get") return false;
  if (
    route.prefix === "/categories" &&
    route.method === "get" &&
    !route.path.endsWith("/usage")
  ) {
    return false;
  }
  if (
    route.prefix === "/store" &&
    route.method === "get" &&
    !route.path.includes("/manage") &&
    route.path !== "/store/admin" &&
    route.path !== "/store/my-store"
  ) {
    return false;
  }
  return true;
};

// Pure no-input, public endpoints that legitimately have no 4xx input/auth failure mode.
const SUCCESS_ONLY_EXEMPT_KEYS = new Set<string>([
  "POST /auth/guest",
  "POST /auth/logout",
]);

export function createCoverageTracker(tags: readonly string[]) {
  const tagSet = new Set(tags);
  const recorded = new Map<string, Set<CoverageKind>>();

  const record = (routeKey: string, kind: CoverageKind) => {
    let set = recorded.get(routeKey);
    if (!set) {
      set = new Set<CoverageKind>();
      recorded.set(routeKey, set);
    }
    set.add(kind);
  };

  const assertStatusMatchesKind = (
    routeKey: string,
    kind: CoverageKind,
    status: number,
  ) => {
    if (kind === "success") {
      expect(
        status >= 200 && status < 300,
        `${routeKey} [success] must be 2xx, got ${status}`,
      ).toBe(true);
    } else if (kind === "auth") {
      expect(
        [401, 403],
        `${routeKey} [auth] must be 401 or 403, got ${status}`,
      ).toContain(status);
    } else if (kind === "validation") {
      expect(
        status,
        `${routeKey} [validation] must be 400, got ${status}`,
      ).toBe(400);
    } else if (kind === "failure") {
      expect(
        status >= 400,
        `${routeKey} [failure] must be >= 400, got ${status}`,
      ).toBe(true);
    }
  };

  const expectStatus = (
    routeKey: string,
    kind: CoverageKind,
    res: { status: number },
    expected: number | readonly number[],
  ) => {
    const allowed = Array.isArray(expected) ? expected : [expected];
    expect(
      allowed,
      `${routeKey} [${kind}] expected status ${allowed.join("|")} but got ${res.status}`,
    ).toContain(res.status);
    assertStatusMatchesKind(routeKey, kind, res.status);
    record(routeKey, kind);
  };

  const assertCovered = () => {
    const routes = discoverExpressRoutes(API_ROUTERS).filter((r) =>
      tagSet.has(r.tag),
    );
    const errors: string[] = [];

    for (const route of routes) {
      const key = routeKeyOf(route);
      const kinds = recorded.get(key) ?? new Set<CoverageKind>();

      if (!kinds.has("success")) {
        errors.push(`${key}: missing "success" case`);
      }

      if (
        !SUCCESS_ONLY_EXEMPT_KEYS.has(key) &&
        !kinds.has("failure") &&
        !kinds.has("auth") &&
        !kinds.has("validation")
      ) {
        errors.push(`${key}: missing any failure/auth/validation case`);
      }

      if (isAuthRequiredRoute(route) && !kinds.has("auth")) {
        errors.push(`${key}: missing "auth" (401/403) case`);
      }

      const hasPathParam = /\{[^}]+\}/.test(route.path);
      const hasBodySchema = Boolean(route.bodySchema);
      if ((hasPathParam || hasBodySchema) && !kinds.has("validation")) {
        errors.push(`${key}: missing "validation" (400) case`);
      }
    }

    // Also catch typos in recorded route keys.
    const liveKeys = new Set(routes.map(routeKeyOf));
    for (const key of recorded.keys()) {
      if (!liveKeys.has(key)) {
        errors.push(`${key}: recorded key does not match any live route in tags [${tags.join(", ")}]`);
      }
    }

    expect(
      errors,
      `Route coverage gaps for [${tags.join(", ")}]:\n${errors.join("\n")}`,
    ).toEqual([]);
  };

  return { record, expectStatus, assertCovered };
}
