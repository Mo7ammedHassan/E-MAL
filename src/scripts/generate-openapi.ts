import crypto from "crypto";
import fs from "fs";
import path from "path";
import { z, type ZodTypeAny } from "zod";
import { WALLET_TRANSACTION_TYPES } from "../apis/wallet/models/wallet-transaction.model";
import { paymentWebhookSchema } from "../apis/order/validations/payment-webhook.validation";

export interface DiscoveredRoute {
  method: string;
  path: string;
  tag: string;
  prefix: string;
  bodySchema?: ZodTypeAny;
}

const normalizePath = (prefix: string, routePath: string): string => {
  const joined = `${prefix}${routePath === "/" ? "" : routePath}`.replace(
    /\/+/g,
    "/",
  );
  const clean = joined.length > 1 ? joined.replace(/\/+$/, "") : joined;
  return clean.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
};

export const discoverExpressRoutes = (
  routers: ReadonlyArray<{ prefix: string; tag: string; router: any }>,
): DiscoveredRoute[] => {
  const discovered: DiscoveredRoute[] = [];

  for (const entry of routers) {
    const stack: any[] = entry.router?.stack ?? [];
    for (const layer of stack) {
      if (!layer?.route) continue;
      const routePaths = Array.isArray(layer.route.path)
        ? layer.route.path
        : [layer.route.path];
      const methods = Object.keys(layer.route.methods || {}).filter(
        (m) => layer.route.methods[m],
      );

      const routeStack: any[] = Array.isArray(layer.route.stack)
        ? layer.route.stack
        : [];
      let bodySchema: ZodTypeAny | undefined;
      for (const routeLayer of routeStack) {
        const candidate = routeLayer?.handle?.zodSchema;
        if (candidate) {
          bodySchema = candidate;
          break;
        }
      }

      for (const rp of routePaths) {
        const fullPath = normalizePath(entry.prefix, String(rp));
        for (const method of methods) {
          discovered.push({
            method: method.toLowerCase(),
            path: fullPath,
            tag: entry.tag,
            prefix: entry.prefix,
            ...(bodySchema ? { bodySchema } : {}),
          });
        }
      }
    }
  }

  return discovered.sort((a, b) => {
    const pathCmp = a.path.localeCompare(b.path);
    return pathCmp !== 0 ? pathCmp : a.method.localeCompare(b.method);
  });
};

const isPublicRoute = (route: DiscoveredRoute): boolean => {
  const key = `${route.method.toUpperCase()} ${route.path}`;
  if (key === "GET /health" || key === "GET /ready") {
    return true;
  }
  if (
    key === "POST /auth/send-phone-verification" ||
    key === "PATCH /auth/phone-verification" ||
    key === "POST /auth/guest/merge"
  ) {
    return false;
  }
  if (route.prefix === "/auth") return true;
  if (
    key === "GET /ratings/store/{storeId}" ||
    key === "GET /ratings/product/{productId}"
  ) {
    return true;
  }
  if (key === "POST /payments/webhook") return true;
  if (route.prefix === "/products" && route.method === "get") return true;
  if (
    route.prefix === "/categories" &&
    route.method === "get" &&
    !route.path.endsWith("/usage")
  ) {
    return true;
  }
  if (
    route.prefix === "/store" &&
    route.method === "get" &&
    !route.path.includes("/manage") &&
    route.path !== "/store/admin" &&
    route.path !== "/store/my-store"
  ) {
    return true;
  }
  return false;
};

const isPaginatedListRoute = (route: DiscoveredRoute): boolean => {
  if (route.method !== "get") return false;
  const listPaths = new Set([
    "/categories",
    "/store",
    "/store/admin",
    "/store/category/{categoryId}",
    "/store/{storeId}/products",
    "/store/{storeId}/manage/products",
    "/store/{storeId}/manage/orders",
    "/store/{storeId}/manage/wallet/transactions",
    "/store/{storeId}/manage/wallet/splits",
    "/store/{storeId}/manage/payouts",
    "/products",
    "/orders",
    "/delivery/orders",
    "/notifications",
    "/notifications/unread",
    "/accounting/ledger",
    "/accounting/payouts",
    "/accounting/cod/riders",
    "/ratings/store/{storeId}",
    "/ratings/product/{productId}",
    "/ratings/my",
    "/reports/my",
    "/reports/admin",
  ]);
  return listPaths.has(route.path);
};

const buildSummary = (route: DiscoveredRoute): string => {
  const verb = route.method.toUpperCase();
  const key = `${verb} ${route.path}`;
  const overrides: Record<string, string> = {
    "GET /health": "Liveness probe for HTTP server health",
    "GET /ready": "Readiness probe checking MongoDB, cache, and queue status",
    "POST /auth/register": "Register a new customer account",
    "POST /auth/login": "Authenticate user and issue access/refresh tokens",
    "POST /auth/refresh": "Rotate refresh token cookie and issue new access token",
    "POST /auth/logout": "Revoke current refresh session and clear cookie",
    "POST /auth/forgot-password": "Send password reset token email",
    "POST /auth/reset-password/{token}": "Reset password using valid reset token",
    "POST /auth/send-code-email-verification": "Send 6-digit email verification code",
    "PATCH /auth/email-verification": "Verify user email using OTP code",
    "POST /auth/send-phone-verification": "Send 6-digit phone verification OTP via SMS/WhatsApp",
    "PATCH /auth/phone-verification": "Verify authenticated user phone number using OTP",
    "POST /auth/guest": "Create an anonymous guest shopping session",
    "POST /auth/guest/merge": "Merge guest cart and wishlist into authenticated user account",
    "POST /ratings": "Submit verified-buyer rating for a store or product",
    "GET /ratings/store/{storeId}": "List public ratings and aggregate score for a store",
    "GET /ratings/product/{productId}": "List public ratings and aggregate score for a product",
    "GET /ratings/my": "List ratings authored by the authenticated user",
    "PATCH /ratings/{id}": "Update your own rating or comment",
    "DELETE /ratings/{id}": "Delete your own rating (or admin moderation)",
    "POST /reports": "Submit a moderation report on a store or product",
    "GET /reports/my": "List moderation reports submitted by the authenticated user",
    "GET /reports/admin": "List moderation reports queue for admins",
    "PATCH /reports/admin/{id}": "Review, resolve, or dismiss a moderation report (admin)",
    "GET /notifications/push-subscriptions": "List active Web Push subscriptions for current user",
    "POST /notifications/push-subscriptions": "Register or update a Web Push subscription",
    "DELETE /notifications/push-subscriptions/{id}": "Remove a Web Push subscription",
    "POST /user/change-password": "Change password and rotate active sessions",
    "GET /orders/quote": "Preview authoritative order totals and delivery fee breakdown",
    "POST /orders": "Create multi-store order atomically from cart",
    "PATCH /orders/{orderId}/accept-partial": "Accept remaining items after partial store rejection",
    "PATCH /orders/{orderId}/cancel": "Cancel order and restore deducted stock",
    "POST /orders/{orderId}/pay": "Create payment session (Kashier or sandbox)",
    "POST /orders/{orderId}/delivery-otp/regenerate": "Regenerate customer delivery confirmation OTP",
    "POST /payments/webhook": "Handle signed payment gateway webhook",
    "POST /payments/{orderId}/refund": "Execute refund and reverse wallet splits atomically",
    "PATCH /delivery/orders/{orderId}/deliver": "Complete delivery with OTP proof and COD confirmation",
    "PATCH /delivery/orders/{orderId}/stores/{storeId}/pickup": "Record rider pickup/handover for a specific store bag",
    "GET /store/{storeId}/manage/orders": "List store-scoped orders with operational workspace view filter",
    "GET /store/{storeId}/manage/orders/counts": "Get live badge counts for each store order workspace view",
    "GET /wallets/platform": "Get platform escrow, revenue wallets, and ledger invariant",
    "GET /accounting/dashboard": "Get accounting reconciliation dashboard",
    "GET /accounting/ledger": "Query or export global immutable ledger (JSON/CSV)",
    "POST /accounting/cod/settle": "Settle rider COD cash and credit stores atomically",
    "GET /store/{storeId}/manage/payout-methods": "List masked payout methods for store",
    "POST /store/{storeId}/manage/payouts": "Request withdrawal from store available balance",
    "PATCH /accounting/payouts/{payoutId}/approve": "Approve pending payout request",
    "PATCH /accounting/payouts/{payoutId}/reject": "Reject payout request and release locked balance",
    "PATCH /accounting/payouts/{payoutId}/pay": "Mark approved payout as paid with transfer reference",
  };
  return overrides[key] || `${verb} ${route.path}`;
};

const extractPathParams = (routePath: string) => {
  const matches = Array.from(routePath.matchAll(/\{([A-Za-z0-9_]+)\}/g));
  return matches.map((m) => {
    const name = m[1];
    const isObjectId =
      name === "id" ||
      name.endsWith("Id") ||
      name.endsWith("id");
    return {
      name,
      in: "path",
      required: true,
      description: isObjectId ? `24-hex MongoDB ObjectId (${name})` : name,
      schema: isObjectId
        ? { type: "string", pattern: "^[a-fA-F0-9]{24}$" }
        : { type: "string", minLength: 1 },
    };
  });
};

const buildQueryParams = (route: DiscoveredRoute) => {
  const params: any[] = [];
  if (isPaginatedListRoute(route)) {
    params.push(
      {
        name: "page",
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: 10000, default: 1 },
      },
      {
        name: "limit",
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
    );
  }
  if (route.method === "get" && route.path === "/store/{storeId}/manage/orders") {
    params.push({
      name: "view",
      in: "query",
      required: false,
      schema: {
        type: "string",
        enum: [
          "all",
          "new",
          "in_progress",
          "ready_for_pickup",
          "completed",
          "waiting_customer",
          "cancelled",
          "issues",
        ],
        default: "all",
      },
    });
  }
  if (
    route.method === "get" &&
    (route.path === "/orders" ||
      route.path === "/notifications" ||
      route.path === "/notifications/unread" ||
      route.path === "/products")
  ) {
    params.push({
      name: "cursor",
      in: "query",
      required: false,
      description:
        "Opaque base64url keyset cursor returned as nextCursor for deep pagination without skip()",
      schema: { type: "string", maxLength: 256 },
    });
  }
  if (route.method === "get" && route.path === "/orders/quote") {
    params.push({
      name: "addressId",
      in: "query",
      required: true,
      schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
    });
  }
  if (
    route.method === "get" &&
    (route.path === "/store" ||
      route.path === "/store/admin" ||
      route.path === "/store/category/{categoryId}")
  ) {
    params.push({
      name: "floor",
      in: "query",
      required: false,
      schema: { type: "string", maxLength: 30 },
    });
  }
  if (route.method === "get" && route.path === "/store/admin") {
    params.push({
      name: "active",
      in: "query",
      required: false,
      schema: { type: "boolean" },
    });
  }
  if (route.method === "get" && route.path === "/accounting/ledger") {
    params.push(
      {
        name: "format",
        in: "query",
        required: false,
        schema: { type: "string", enum: ["json", "csv"], default: "json" },
      },
      {
        name: "type",
        in: "query",
        required: false,
        schema: { type: "string", enum: [...WALLET_TRANSACTION_TYPES] },
      },
      {
        name: "walletId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
      {
        name: "orderId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
      {
        name: "from",
        in: "query",
        required: false,
        schema: { type: "string", format: "date-time" },
      },
      {
        name: "to",
        in: "query",
        required: false,
        schema: { type: "string", format: "date-time" },
      },
    );
  }
  if (route.method === "get" && route.path === "/accounting/payouts") {
    params.push(
      {
        name: "status",
        in: "query",
        required: false,
        schema: {
          type: "string",
          enum: ["pending", "approved", "paid", "rejected"],
        },
      },
      {
        name: "storeId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
    );
  }
  if (route.method === "get" && route.path === "/reports/admin") {
    params.push(
      {
        name: "status",
        in: "query",
        required: false,
        schema: {
          type: "string",
          enum: ["pending", "reviewing", "resolved", "dismissed"],
        },
      },
      {
        name: "targetType",
        in: "query",
        required: false,
        schema: { type: "string", enum: ["store", "product"] },
      },
    );
  }
  if (route.method === "get" && route.path === "/products") {
    params.push(
      {
        name: "storeId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
      {
        name: "shopId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
      {
        name: "category",
        in: "query",
        required: false,
        schema: { type: "string" },
      },
      {
        name: "search",
        in: "query",
        required: false,
        schema: { type: "string" },
      },
      {
        name: "minPrice",
        in: "query",
        required: false,
        schema: { type: "number", minimum: 0 },
      },
      {
        name: "maxPrice",
        in: "query",
        required: false,
        schema: { type: "number", minimum: 0 },
      },
      {
        name: "sort",
        in: "query",
        required: false,
        schema: {
          type: "string",
          enum: ["price-asc", "price-desc", "newest", "best-selling"],
        },
      },
      {
        name: "color",
        in: "query",
        required: false,
        schema: { type: "string" },
      },
      {
        name: "size",
        in: "query",
        required: false,
        schema: { type: "string" },
      },
    );
  }
  if (route.method === "get" && route.path === "/products/{slug}") {
    params.push(
      {
        name: "storeId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
      {
        name: "shopId",
        in: "query",
        required: false,
        schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
      },
    );
  }
  if (route.method === "get" && route.path === "/store/{storeId}/products") {
    params.push({
      name: "search",
      in: "query",
      required: false,
      schema: { type: "string" },
    });
  }
  if (
    route.method === "get" &&
    route.path === "/store/{storeId}/manage/products"
  ) {
    params.push(
      {
        name: "search",
        in: "query",
        required: false,
        schema: { type: "string" },
      },
      {
        name: "isActive",
        in: "query",
        required: false,
        schema: { type: "boolean" },
      },
    );
  }
  if (
    route.method === "post" &&
    (route.path === "/auth/guest/merge" ||
      route.path === "/auth/login" ||
      route.path === "/auth/register")
  ) {
    params.push({
      name: "x-guest-session",
      in: "header",
      required: false,
      description: "Optional guest session token to merge shopping cart/wishlist",
      schema: { type: "string" },
    });
  }
  return params;
};

const convertZodBodySchema = (schema: ZodTypeAny): Record<string, any> => {
  try {
    const raw = z.toJSONSchema(schema, {
      target: "draft-2020-12",
      io: "input",
      unrepresentable: "any",
    }) as Record<string, any>;
    delete raw.$schema;
    return raw;
  } catch {
    return { type: "object" };
  }
};

export const buildOpenApiSpec = (
  routers: ReadonlyArray<{ prefix: string; tag: string; router: any }>,
) => {
  const routes = discoverExpressRoutes(routers);
  const paths: Record<string, Record<string, any>> = {};
  const tagSet = new Set<string>();

  for (const route of routes) {
    tagSet.add(route.tag);
    if (!paths[route.path]) {
      paths[route.path] = {};
    }

    const parameters = [
      ...extractPathParams(route.path),
      ...buildQueryParams(route),
    ];

    const isWebhook =
      route.method === "post" && route.path === "/payments/webhook";
    const isRefreshOrLogout =
      route.path === "/auth/refresh" || route.path === "/auth/logout";
    const isAuthOrGuest =
      route.prefix === "/cart" || route.prefix === "/wishlist";

    let security: any[] | undefined;
    if (isWebhook) {
      security = [{ webhookSignature: [] }, { kashierSignature: [] }];
    } else if (isRefreshOrLogout) {
      security = [{ refreshCookie: [] }];
    } else if (isAuthOrGuest) {
      security = [{ bearerAuth: [] }, { guestSession: [] }];
    } else if (!isPublicRoute(route)) {
      security = [{ bearerAuth: [] }];
    }

    const successCode =
      route.method === "post" &&
      !route.path.endsWith("/login") &&
      !route.path.endsWith("/refresh") &&
      !route.path.endsWith("/logout") &&
      !route.path.endsWith("/webhook") &&
      !route.path.endsWith("/refund") &&
      !route.path.endsWith("/pay") &&
      !route.path.endsWith("/regenerate") &&
      !route.path.endsWith("/settle") &&
      !route.path.endsWith("/forgot-password") &&
      !route.path.endsWith("/send-code-email-verification") &&
      !route.path.endsWith("/send-phone-verification") &&
      !route.path.endsWith("/guest/merge") &&
      !route.path.endsWith("/change-password") &&
      !route.path.includes("/reset-password/") &&
      !route.path.endsWith("/replace") &&
      route.path !== "/cart/item" &&
      route.path !== "/wishlist/item"
        ? "201"
        : "200";

    const isHealthProbe =
      route.method === "get" &&
      (route.path === "/health" || route.path === "/ready");

    if (isHealthProbe) {
      const okStatus = route.path === "/health" ? "ok" : "ready";
      const downStatus =
        route.path === "/health" ? "shutting_down" : "not_ready";
      paths[route.path][route.method] = {
        tags: [route.tag],
        summary: buildSummary(route),
        responses: {
          "200": {
            description: "Healthy / ready",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: okStatus },
                  },
                },
              },
            },
          },
          "503": {
            description: "Shutting down or dependency unavailable",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: downStatus },
                  },
                },
              },
            },
          },
        },
      };
      continue;
    }

    const op: Record<string, any> = {
      tags: [route.tag],
      summary: buildSummary(route),
      ...(security ? { security } : {}),
      ...(parameters.length ? { parameters } : {}),
      responses: {
        [successCode]: {
          description: "Success",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  status: { type: "string", example: "success" },
                },
              },
            },
            ...(route.method === "get" && route.path === "/accounting/ledger"
              ? {
                  "text/csv": {
                    schema: { type: "string" },
                  },
                }
              : {}),
          },
        },
        "400": {
          description: "Validation or business rule error",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
        ...(!isPublicRoute(route) || isWebhook || route.path === "/auth/refresh"
          ? {
              "401": {
                description: "Unauthorized or invalid signature",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/ErrorResponse" },
                  },
                },
              },
            }
          : {}),
        ...(!isPublicRoute(route)
          ? {
              "403": {
                description: "Forbidden",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/ErrorResponse" },
                  },
                },
              },
            }
          : {}),
        ...(extractPathParams(route.path).length > 0
          ? {
              "404": {
                description: "Resource not found",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/ErrorResponse" },
                  },
                },
              },
            }
          : {}),
        "409": {
          description: "Conflict / concurrency / invalid state transition",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
      },
    };

    if (route.method === "post" || route.method === "patch") {
      const schemaSource = isWebhook ? paymentWebhookSchema : route.bodySchema;
      if (schemaSource) {
        const jsonSchema = convertZodBodySchema(schemaSource);
        const hasRequired =
          Array.isArray(jsonSchema.required) && jsonSchema.required.length > 0;
        op.requestBody = {
          required: hasRequired,
          content: {
            "application/json": {
              schema: jsonSchema,
            },
          },
        };
      }
    }

    paths[route.path][route.method] = op;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "E-Mall Backend API",
      version: "2.0.0",
      description:
        "Multi-store mall e-commerce API with inventory tracking, delivery fee engine, double-entry wallets, payouts, COD settlement, Kashier/sandbox payments, and delivery OTP proof.",
    },
    servers: [{ url: "http://localhost:4000", description: "Local development" }],
    tags: Array.from(tagSet)
      .sort()
      .map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
        guestSession: {
          type: "apiKey",
          in: "header",
          name: "x-guest-session",
        },
        refreshCookie: {
          type: "apiKey",
          in: "cookie",
          name: "refreshToken",
        },
        webhookSignature: {
          type: "apiKey",
          in: "header",
          name: "x-webhook-signature",
        },
        kashierSignature: {
          type: "apiKey",
          in: "header",
          name: "x-kashier-signature",
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["fail", "error"] },
            message: { type: "string" },
          },
          required: ["status", "message"],
        },
        PaginationMeta: {
          type: "object",
          properties: {
            page: { type: "integer", minimum: 1 },
            limit: { type: "integer", minimum: 1, maximum: 100 },
            total: { type: "integer", minimum: 0 },
            totalPages: { type: "integer", minimum: 0 },
          },
          required: ["page", "limit", "total", "totalPages"],
        },
        User: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            email: { type: "string", format: "email" },
            phoneNumber: { type: "string" },
            role: {
              type: "string",
              enum: ["admin", "user", "owner", "accounting", "fulfillment"],
            },
            isActive: { type: "boolean" },
            isEmailVerified: { type: "boolean" },
          },
        },
        Category: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            slug: { type: "string" },
            parent: { type: ["object", "null"] },
          },
        },
        Store: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            logo: { type: "string" },
            floor: { type: "string" },
            isActive: { type: "boolean" },
            openingTime: { type: "string" },
            closingTime: { type: "string" },
            category: { type: ["object", "null"] },
          },
        },
        Product: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            slug: { type: "string" },
            description: { type: "string" },
            images: { type: "array", items: { type: "string" } },
            salesCount: { type: "integer" },
            isActive: { type: "boolean" },
            variants: { type: "array", items: { type: "object" } },
          },
        },
        Cart: {
          type: "object",
          properties: {
            _id: { type: "string" },
            items: { type: "array", items: { type: "object" } },
            totalPrice: { type: "number" },
          },
        },
        WishList: {
          type: "object",
          properties: {
            _id: { type: "string" },
            items: { type: "array", items: { type: "object" } },
          },
        },
        Address: {
          type: "object",
          properties: {
            _id: { type: "string" },
            street: { type: "string" },
            city: { type: "string" },
            distanceMark: { type: "string" },
            phone: { type: "string" },
            isDefault: { type: "boolean" },
          },
        },
        Order: {
          type: "object",
          properties: {
            _id: { type: "string" },
            orderStatus: { type: "string" },
            stores: { type: "array", items: { type: "object" } },
            payment: { type: "object" },
            delivery: { type: "object" },
            totals: { type: "object" },
          },
        },
        OrderQuote: {
          type: "object",
          properties: {
            address: { $ref: "#/components/schemas/Address" },
            stores: { type: "array", items: { type: "object" } },
            totals: { type: "object" },
            deliveryFeeBreakdown: { type: "object" },
          },
        },
        Payment: {
          type: "object",
          properties: {
            _id: { type: "string" },
            orderId: { type: "string" },
            method: { type: "string", enum: ["cod", "kashier"] },
            provider: { type: "string", enum: ["cod", "kashier", "sandbox"] },
            providerOrderId: { type: "string" },
            amountMinor: { type: "integer" },
            currency: { type: "string" },
            status: { type: "string" },
          },
        },
        Wallet: {
          type: "object",
          properties: {
            _id: { type: ["string", "null"] },
            type: { type: "string" },
            code: { type: "string" },
            currency: { type: "string" },
            pendingBalanceMinor: { type: "integer" },
            availableBalanceMinor: { type: "integer" },
            lockedBalanceMinor: { type: "integer" },
          },
        },
        WalletTransaction: {
          type: "object",
          properties: {
            _id: { type: "string" },
            journalId: { type: "string" },
            type: { type: "string" },
            direction: { type: "string", enum: ["debit", "credit"] },
            bucket: { type: "string", enum: ["pending", "available", "locked"] },
            amountMinor: { type: "integer" },
            balanceBeforeMinor: { type: "integer" },
            balanceAfterMinor: { type: "integer" },
          },
        },
        PaymentSplit: {
          type: "object",
          properties: {
            _id: { type: "string" },
            orderId: { type: "string" },
            storeId: { type: "string" },
            grossAmountMinor: { type: "integer" },
            commissionRate: { type: "number" },
            commissionAmountMinor: { type: "integer" },
            netPayoutAmountMinor: { type: "integer" },
            status: { type: "string", enum: ["pending", "released", "reversed"] },
          },
        },
        PayoutMethod: {
          type: "object",
          properties: {
            _id: { type: "string" },
            type: {
              type: "string",
              enum: ["BANK", "VODAFONE", "ETISALAT", "ORANGE"],
            },
            accountName: { type: "string" },
            maskedReference: { type: "string" },
            isActive: { type: "boolean" },
            isDefault: { type: "boolean" },
          },
        },
        PayoutRequest: {
          type: "object",
          properties: {
            _id: { type: "string" },
            storeId: { type: "string" },
            amountMinor: { type: "integer" },
            status: {
              type: "string",
              enum: ["pending", "approved", "paid", "rejected"],
            },
            transferReference: { type: ["string", "null"] },
          },
        },
      },
    },
    paths,
  };
};

if (require.main === module) {
  process.env.NODE_ENV = process.env.NODE_ENV || "test";
  // Ephemeral random keys strictly for loading Express router metadata without .env.
  if (!process.env.JWT_SECRET_KEY || process.env.JWT_SECRET_KEY.length < 32) {
    process.env.JWT_SECRET_KEY = crypto.randomBytes(32).toString("hex");
  }
  if (
    !process.env.JWT_REFRESH_SECRET_KEY ||
    process.env.JWT_REFRESH_SECRET_KEY.length < 32
  ) {
    process.env.JWT_REFRESH_SECRET_KEY = crypto.randomBytes(32).toString("hex");
  }
  if (
    !process.env.TOKEN_HASH_SECRET ||
    process.env.TOKEN_HASH_SECRET.length < 32
  ) {
    process.env.TOKEN_HASH_SECRET = crypto.randomBytes(32).toString("hex");
  }
  // Lazy-import app so env setup above takes effect first.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { API_ROUTERS } = require("../app");
  const spec = buildOpenApiSpec(API_ROUTERS);
  const outPath = path.resolve(__dirname, "../../swagger/e-mall.openapi.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(spec, null, 2)}\n`, "utf-8");
  const routeCount = Object.values(spec.paths).reduce(
    (sum: number, methods: any) => sum + Object.keys(methods).length,
    0,
  );
  console.log(
    `Generated OpenAPI 3.1 spec: ${Object.keys(spec.paths).length} paths, ${routeCount} operations -> ${outPath}`,
  );
}
