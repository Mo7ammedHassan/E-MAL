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

interface EndpointDoc {
  summary: string;
  description: string;
}

const TAG_DESCRIPTIONS: Record<string, string> = {
  Accounting: "Financial dashboard, immutable ledger exports, payout approvals, and rider COD settlement.",
  Addresses: "Manage customer delivery addresses and the default shipping address.",
  Auth: "Account registration, login, token refresh, verification OTPs, password reset, and guest sessions.",
  Cart: "Shopping cart operations for both authenticated users and guest sessions.",
  Categories: "Mall category browsing and admin category management, usage checks, and safe replacement.",
  Delivery: "Fulfillment rider queue, order assignment, per-store bag handover, and OTP-verified delivery.",
  Health: "HTTP server liveness and dependency readiness probes.",
  Notifications: "In-app notification inbox, unread counters, and Web Push device subscriptions.",
  Orders: "Order pricing quote, checkout, partial-order acceptance, cancellation, payment initiation, and delivery OTP regeneration.",
  Payments: "Signed payment gateway webhooks and manual refund execution.",
  Products: "Public mall product catalog search, filtering, and slug details.",
  Ratings: "Verified-buyer ratings and reviews for stores and products.",
  Reports: "Moderation reports submitted by users and reviewed by admins.",
  Store: "Public storefronts plus owner/admin store management, products, orders workspace, wallet, and payouts.",
  User: "Authenticated user account security settings.",
  Wallets: "Platform-level escrow and revenue wallet overview with ledger invariant check.",
  Wishlist: "Saved wishlist items for both authenticated users and guest sessions.",
};

const ENDPOINT_DOCS: Record<string, EndpointDoc> = {
  // Health (2)
  "GET /health": {
    summary: "Health Check (Liveness)",
    description: "Public liveness probe. Returns 200 ok while running and 503 shutting_down during graceful shutdown.",
  },
  "GET /ready": {
    summary: "Readiness Check",
    description: "Public readiness probe checking MongoDB ping (2s timeout), cache backend, and job queue mode. Returns 503 if shutting down or MongoDB is unreachable.",
  },

  // Auth (12)
  "POST /auth/register": {
    summary: "Register Account",
    description: "Public. Creates a new customer account with empty cart and wishlist, sets refreshToken cookie, and optionally merges an x-guest-session.",
  },
  "POST /auth/login": {
    summary: "Login",
    description: "Public. Authenticates a user with email and password, issues a short-lived JWT access token and refreshToken cookie, and optionally merges a guest session.",
  },
  "POST /auth/refresh": {
    summary: "Refresh Access Token",
    description: "Uses the HttpOnly refreshToken cookie to atomically rotate the session and return a fresh access token. Detects refresh token reuse.",
  },
  "POST /auth/logout": {
    summary: "Logout",
    description: "Revokes the current refresh session if present and clears the refreshToken cookie. Safe and idempotent even without a valid cookie.",
  },
  "POST /auth/forgot-password": {
    summary: "Forgot Password",
    description: "Public. Queues a password reset link email for valid accounts. Always returns 200 to prevent email enumeration.",
  },
  "POST /auth/reset-password/{token}": {
    summary: "Reset Password",
    description: "Public. Resets the user password using a valid 64-hex reset token and revokes active sessions.",
  },
  "POST /auth/send-code-email-verification": {
    summary: "Send Email OTP",
    description: "Public. Queues a 6-digit email verification OTP with cooldown and resend limits. Returns generic 200 to prevent email enumeration.",
  },
  "PATCH /auth/email-verification": {
    summary: "Verify Email OTP",
    description: "Public. Confirms a user email address using the 6-digit verifyCode sent by email.",
  },
  "POST /auth/send-phone-verification": {
    summary: "Send Phone OTP",
    description: "Authenticated user. Sends a 6-digit phone verification OTP via SMS or WhatsApp (defaults to sms if body is omitted).",
  },
  "PATCH /auth/phone-verification": {
    summary: "Verify Phone OTP",
    description: "Authenticated user. Marks the account phone number as verified using the 6-digit verifyCode.",
  },
  "POST /auth/guest": {
    summary: "Create Guest Session",
    description: "Public. Creates an anonymous guest shopping session and returns a guestToken (also set in the guestSession cookie) for cart and wishlist.",
  },
  "POST /auth/guest/merge": {
    summary: "Merge Guest Session",
    description: "Authenticated user. Merges items from a guest cart and wishlist (via x-guest-session header, body, or cookie) into the user account.",
  },

  // User (1)
  "POST /user/change-password": {
    summary: "Change Password",
    description: "Authenticated user. Changes password after verifying oldPassword, revokes all old sessions, and issues fresh tokens.",
  },

  // Categories (7)
  "GET /categories": {
    summary: "List Categories",
    description: "Public, cached. Returns mall categories sorted alphabetically with bounded pagination (page, limit).",
  },
  "POST /categories": {
    summary: "Create Category",
    description: "Admin only. Creates a new category with optional parentId and category-level commissionRate override.",
  },
  "GET /categories/{id}": {
    summary: "Get Category",
    description: "Public, cached. Returns a single category with its parent category summary.",
  },
  "PATCH /categories/{id}": {
    summary: "Update Category",
    description: "Admin only. Updates category name, parentId (with cycle protection), or commissionRate override.",
  },
  "DELETE /categories/{id}": {
    summary: "Delete Category",
    description: "Admin only. Deletes an unused category. Fails with 400 if linked to stores, products, or subcategories.",
  },
  "GET /categories/{id}/usage": {
    summary: "Get Category Usage",
    description: "Admin only. Returns counts of products, stores, and child categories referencing this category.",
  },
  "POST /categories/{id}/replace": {
    summary: "Replace Category",
    description: "Admin only. Atomically migrates stores, products, and subcategories to replacementCategoryId, then deletes the old category.",
  },

  // Products (2)
  "GET /products": {
    summary: "List Products",
    description: "Public, cached. Searches and filters active mall products by store, category, price range, color, size, and sort order with page or cursor pagination.",
  },
  "GET /products/{slug}": {
    summary: "Get Product by Slug",
    description: "Public, cached. Returns full product details and variants by slug, optionally scoped to a specific storeId or shopId.",
  },

  // Addresses (7)
  "GET /addresses": {
    summary: "List My Addresses",
    description: "Authenticated user. Returns all saved delivery addresses belonging to the current user.",
  },
  "POST /addresses": {
    summary: "Create Address",
    description: "Authenticated user. Adds a delivery address (maximum 10 per user). If isDefault is true, unsets previous default.",
  },
  "GET /addresses/default": {
    summary: "Get Default Address",
    description: "Authenticated user. Returns the user's current default delivery address, or 404 if none is set.",
  },
  "GET /addresses/{id}": {
    summary: "Get Address",
    description: "Authenticated user. Returns a single saved address owned by the current user.",
  },
  "PATCH /addresses/{id}": {
    summary: "Update Address",
    description: "Authenticated user. Updates street, city, distanceMark, phone, or notes on an owned address.",
  },
  "PATCH /addresses/{id}/default": {
    summary: "Set Default Address",
    description: "Authenticated user. Marks the selected owned address as default (body is optional).",
  },
  "DELETE /addresses/{id}": {
    summary: "Delete Address",
    description: "Authenticated user. Deletes a saved delivery address owned by the current user.",
  },

  // Cart (6)
  "GET /cart": {
    summary: "Get Cart",
    description: "User or Guest. Returns current cart items grouped with live variant pricing and subtotal.",
  },
  "POST /cart/item": {
    summary: "Add Item to Cart",
    description: "User or Guest. Adds a product variant to the cart or increments its quantity after checking active product and stock.",
  },
  "PATCH /cart/item/{variantId}/decrease": {
    summary: "Decrease Cart Item",
    description: "User or Guest. Decreases a cart item quantity (defaults to 1 when body is omitted) and removes it if quantity reaches 0.",
  },
  "PATCH /cart/items/{variantId}/decrease": {
    summary: "Decrease Cart Item (Alias)",
    description: "User or Guest. Backward-compatible plural alias for PATCH /cart/item/{variantId}/decrease.",
  },
  "DELETE /cart/item/{variantId}": {
    summary: "Remove Cart Item",
    description: "User or Guest. Removes a specific product variant completely from the cart.",
  },
  "DELETE /cart": {
    summary: "Clear Cart",
    description: "User or Guest. Removes all items from the current cart.",
  },

  // Wishlist (4)
  "GET /wishlist": {
    summary: "Get Wishlist",
    description: "User or Guest. Returns saved wishlist items with current product and variant information.",
  },
  "POST /wishlist/item": {
    summary: "Add Item to Wishlist",
    description: "User or Guest. Saves a product variant to the wishlist if not already present.",
  },
  "DELETE /wishlist/item/{variantId}": {
    summary: "Remove Wishlist Item",
    description: "User or Guest. Removes a specific product variant from the wishlist.",
  },
  "DELETE /wishlist": {
    summary: "Clear Wishlist",
    description: "User or Guest. Removes all saved items from the wishlist.",
  },

  // Notifications (9)
  "GET /notifications": {
    summary: "List Notifications",
    description: "Authenticated user. Returns all notifications for the current user using page or cursor pagination.",
  },
  "GET /notifications/unread": {
    summary: "List Unread Notifications",
    description: "Authenticated user. Returns only unread notifications using page or cursor pagination.",
  },
  "GET /notifications/unread-count": {
    summary: "Get Unread Count",
    description: "Authenticated user. Returns the total number of unread notifications for badge display.",
  },
  "PATCH /notifications/{id}/read": {
    summary: "Mark Notification Read",
    description: "Authenticated user. Marks a single owned notification as read.",
  },
  "PATCH /notifications/read-all": {
    summary: "Mark All Read",
    description: "Authenticated user. Marks every unread notification for the current user as read.",
  },
  "DELETE /notifications/{id}": {
    summary: "Delete Notification",
    description: "Authenticated user. Deletes a single owned notification from the inbox.",
  },
  "GET /notifications/push-subscriptions": {
    summary: "List Push Subscriptions",
    description: "Authenticated user. Lists active Web Push subscriptions registered for the current user.",
  },
  "POST /notifications/push-subscriptions": {
    summary: "Register Push Subscription",
    description: "Authenticated user. Registers or updates a Web Push endpoint (max 10 active per user; transfers shared device endpoints).",
  },
  "DELETE /notifications/push-subscriptions/{id}": {
    summary: "Delete Push Subscription",
    description: "Authenticated user. Removes an owned Web Push subscription so it no longer receives pushes.",
  },

  // Ratings (6)
  "GET /ratings/store/{storeId}": {
    summary: "List Store Ratings",
    description: "Public, cached. Returns paginated ratings and aggregate score for an active store (reviewer PII is stripped).",
  },
  "GET /ratings/product/{productId}": {
    summary: "List Product Ratings",
    description: "Public, cached. Returns paginated ratings and aggregate score for an active product (reviewer PII is stripped).",
  },
  "GET /ratings/my": {
    summary: "List My Ratings",
    description: "Authenticated user. Returns ratings authored by the current user.",
  },
  "POST /ratings": {
    summary: "Create Rating",
    description: "Verified buyer only. Submits a 1–5 star rating for a delivered store or product and updates aggregate rating atomically.",
  },
  "PATCH /ratings/{id}": {
    summary: "Update Rating",
    description: "Author only. Updates rating score or comment and recalculates aggregate statistics.",
  },
  "DELETE /ratings/{id}": {
    summary: "Delete Rating",
    description: "Author or Admin. Deletes a rating and recalculates aggregate statistics.",
  },

  // Reports (4)
  "POST /reports": {
    summary: "Create Report",
    description: "Authenticated user. Reports a store or product for moderation (self-reports and duplicate open reports are blocked).",
  },
  "GET /reports/my": {
    summary: "List My Reports",
    description: "Authenticated user. Returns moderation reports submitted by the current user.",
  },
  "GET /reports/admin": {
    summary: "List Reports Queue",
    description: "Admin only. Lists moderation reports with optional status and targetType filters.",
  },
  "PATCH /reports/admin/{id}": {
    summary: "Review Report",
    description: "Admin only. Moves a report to reviewing, resolved, or dismissed with an optional resolution note.",
  },

  // Orders (8)
  "GET /orders/quote": {
    summary: "Get Order Quote",
    description: "Authenticated user. Previews authoritative cart items total, multi-store delivery fee breakdown, and grand total for the chosen address.",
  },
  "GET /orders": {
    summary: "List My Orders",
    description: "Authenticated user. Lists orders placed by the current user with page or cursor pagination.",
  },
  "GET /orders/{orderId}": {
    summary: "Get Order Details",
    description: "Authenticated user (order owner). Returns full order snapshot, store statuses, totals, payment, and delivery status.",
  },
  "POST /orders": {
    summary: "Create Order",
    description: "Authenticated user with verified email. Atomically creates a multi-store order from the cart, deducts tracked inventory, and clears the cart.",
  },
  "PATCH /orders/{orderId}/accept-partial": {
    summary: "Accept Partial Order",
    description: "Order owner. Accepts remaining ready/active stores after another store rejected items, recalculating totals and delivery fees.",
  },
  "PATCH /orders/{orderId}/cancel": {
    summary: "Cancel Order",
    description: "Order owner. Cancels an eligible order (before bag pickup/delivery), restores deducted stock, and is idempotent if already cancelled.",
  },
  "POST /orders/{orderId}/pay": {
    summary: "Create Payment Session",
    description: "Order owner. Creates a Kashier or sandbox payment session for an online order in waiting_payment state.",
  },
  "POST /orders/{orderId}/delivery-otp/regenerate": {
    summary: "Regenerate Delivery OTP",
    description: "Order owner. Issues a fresh 6-digit delivery confirmation code while the order is on_the_way and resets failed attempts.",
  },

  // Delivery (7)
  "GET /delivery/orders": {
    summary: "List Delivery Orders",
    description: "Fulfillment rider or Admin. Lists orders ready for assignment or assigned to the rider with bounded pagination.",
  },
  "PATCH /delivery/orders/{orderId}/assign": {
    summary: "Assign Delivery Order",
    description: "Fulfillment rider or Admin. Assigns a ready order to a rider (self-assigns if riderId is omitted).",
  },
  "PATCH /delivery/orders/{orderId}/reassign": {
    summary: "Reassign Delivery Order",
    description: "Admin only. Reassigns or unassigns a rider before any store bag has been picked up or delivered.",
  },
  "PATCH /delivery/orders/{orderId}/collect": {
    summary: "Start Collecting Order",
    description: "Assigned rider or Admin. Moves delivery status to collecting before scanning/picking up store bags.",
  },
  "PATCH /delivery/orders/{orderId}/stores/{storeId}/pickup": {
    summary: "Pick Up Store Bag",
    description: "Assigned rider or Admin. Records handover of a specific ready store bag and blocks further store/customer edits for it.",
  },
  "PATCH /delivery/orders/{orderId}/start": {
    summary: "Start Delivery Trip",
    description: "Assigned rider or Admin. Moves delivery to on_the_way and sends the customer a private 6-digit delivery confirmation OTP.",
  },
  "PATCH /delivery/orders/{orderId}/deliver": {
    summary: "Complete Delivery",
    description: "Assigned rider or Admin. Verifies the 6-digit delivery OTP (and codCashReceived for COD), marks order delivered, increments sales, and settles wallet ledger.",
  },

  // Payments (2)
  "POST /payments/webhook": {
    summary: "Payment Webhook",
    description: "Gateway callback authenticated via x-kashier-signature or x-webhook-signature HMAC. Idempotently settles paid, failed, or refunded events.",
  },
  "POST /payments/{orderId}/refund": {
    summary: "Refund Order Payment",
    description: "Admin or Accounting. Executes a gateway refund for a cancelled paid online order and reverses wallet splits atomically.",
  },

  // Wallets (1)
  "GET /wallets/platform": {
    summary: "Get Platform Wallets",
    description: "Admin or Accounting. Returns platform escrow, revenue wallets, and global double-entry ledger balance invariant check.",
  },

  // Accounting (8)
  "GET /accounting/dashboard": {
    summary: "Get Accounting Dashboard",
    description: "Admin or Accounting. Returns reconciliation KPIs covering escrow, pending payouts, unsettled COD, and ledger balance.",
  },
  "GET /accounting/ledger": {
    summary: "Export Accounting Ledger",
    description: "Admin or Accounting. Queries global immutable wallet transactions by type, walletId, orderId, or date range in JSON or CSV format.",
  },
  "GET /accounting/payouts": {
    summary: "List Payout Requests",
    description: "Admin or Accounting. Lists store payout requests filtered optionally by status or storeId.",
  },
  "PATCH /accounting/payouts/{payoutId}/approve": {
    summary: "Approve Payout",
    description: "Admin or Accounting. Moves a pending payout request to approved status while keeping funds locked.",
  },
  "PATCH /accounting/payouts/{payoutId}/reject": {
    summary: "Reject Payout",
    description: "Admin or Accounting. Rejects a payout request with a reason and releases locked funds back to the store available balance.",
  },
  "PATCH /accounting/payouts/{payoutId}/pay": {
    summary: "Mark Payout Paid",
    description: "Admin or Accounting. Marks an approved payout as paid with a required transferReference and debits locked funds.",
  },
  "GET /accounting/cod/riders": {
    summary: "List Riders Unsettled COD",
    description: "Admin or Accounting. Lists fulfillment riders holding unsettled cash-on-delivery orders and total liability amounts.",
  },
  "POST /accounting/cod/settle": {
    summary: "Settle Rider COD",
    description: "Admin or Accounting. Settles collected COD cash from a rider and atomically credits store wallets and platform revenue.",
  },

  // Store (29)
  "GET /store": {
    summary: "List Active Stores",
    description: "Public, cached. Returns active mall stores with optional floor filter and bounded pagination.",
  },
  "POST /store": {
    summary: "Create Store",
    description: "Admin only. Creates a store assigned to an active user (promotes regular user to owner) and initializes its wallet.",
  },
  "GET /store/admin": {
    summary: "List All Stores (Admin)",
    description: "Admin only. Lists both active and inactive stores with optional active and floor filters.",
  },
  "GET /store/my-store": {
    summary: "Get My Store",
    description: "Store Owner or Admin. Returns the store owned by the currently authenticated user.",
  },
  "GET /store/category/{categoryId}": {
    summary: "List Stores by Category",
    description: "Public, cached. Returns active stores belonging to the specified category with optional floor filter.",
  },
  "GET /store/{storeId}": {
    summary: "Get Store Details",
    description: "Public, cached. Returns public storefront details for an active store.",
  },
  "GET /store/{storeId}/products": {
    summary: "List Store Products",
    description: "Public, cached. Returns active products belonging to a store with optional search and pagination.",
  },
  "GET /store/{storeId}/products/{productId}": {
    summary: "Get Store Product",
    description: "Public, cached. Returns a single active product and its variants from a specific store.",
  },
  "PATCH /store/{storeId}/manage/settings": {
    summary: "Update Store Settings",
    description: "Store Owner or Admin. Updates store details, hours, and floor (only Admin can change isActive or commissionRate).",
  },
  "GET /store/{storeId}/manage/dashboard": {
    summary: "Get Store Dashboard",
    description: "Store Owner or Admin, cached. Returns store KPIs including orders, products, revenue, and best-selling items.",
  },
  "DELETE /store/{storeId}/manage/delete": {
    summary: "Delete Store",
    description: "Admin only. Soft-deletes a store and cascades safely if it has no blocking orders, payouts, or unsettled balances.",
  },
  "GET /store/{storeId}/manage/products": {
    summary: "Manage: List Products",
    description: "Store Owner or Admin. Lists all store products (including inactive ones) with search, isActive, and pagination.",
  },
  "POST /store/{storeId}/manage/products": {
    summary: "Manage: Create Product",
    description: "Store Owner or Admin. Creates a new product with variants, pricing, optional sale window, and stock tracking.",
  },
  "GET /store/{storeId}/manage/products/{productId}": {
    summary: "Manage: Get Product",
    description: "Store Owner or Admin. Returns full product management details including inactive products and stock counts.",
  },
  "PATCH /store/{storeId}/manage/products/{productId}": {
    summary: "Manage: Update Product",
    description: "Store Owner or Admin. Updates product fields, categories, existing variants, or appends a new variant via addVariant.",
  },
  "DELETE /store/{storeId}/manage/products/{productId}": {
    summary: "Manage: Delete Product",
    description: "Store Owner or Admin. Soft-deletes/removes a product from the store catalog and invalidates product caches.",
  },
  "GET /store/{storeId}/manage/orders": {
    summary: "Manage: List Orders",
    description: "Store Owner or Admin. Lists store-isolated order slices filtered by workspace view (new, in_progress, ready_for_pickup, waiting_customer, completed, cancelled, issues).",
  },
  "GET /store/{storeId}/manage/orders/counts": {
    summary: "Manage: Order Counts",
    description: "Store Owner or Admin. Returns live badge counts for every store order workspace view using a single $facet query.",
  },
  "GET /store/{storeId}/manage/orders/{orderId}": {
    summary: "Manage: Get Order",
    description: "Store Owner or Admin. Returns only this store's slice and safe operational flags, stripping buyer PII and other stores.",
  },
  "PATCH /store/{storeId}/manage/orders/{orderId}": {
    summary: "Manage: Update Order Status",
    description: "Store Owner or Admin. Moves the store slice to preparing, ready, or rejected (with reason/missingItems). Blocked after cancel or bag pickup.",
  },
  "GET /store/{storeId}/manage/wallet": {
    summary: "Manage: Get Store Wallet",
    description: "Store Owner, Accounting, or Admin. Returns pending, available, and locked balance buckets for the store wallet.",
  },
  "GET /store/{storeId}/manage/wallet/transactions": {
    summary: "Manage: Wallet Transactions",
    description: "Store Owner, Accounting, or Admin. Returns paginated immutable ledger entries affecting this store wallet.",
  },
  "GET /store/{storeId}/manage/wallet/splits": {
    summary: "Manage: Payment Splits",
    description: "Store Owner, Accounting, or Admin. Returns per-order gross, commission, and net payout split snapshots for the store.",
  },
  "GET /store/{storeId}/manage/payout-methods": {
    summary: "Manage: List Payout Methods",
    description: "Store Owner, Accounting, or Admin. Returns masked bank and mobile-wallet payout destinations configured for the store.",
  },
  "POST /store/{storeId}/manage/payout-methods": {
    summary: "Manage: Add Payout Method",
    description: "Store Owner or Admin. Adds a BANK, VODAFONE, ETISALAT, or ORANGE payout destination.",
  },
  "PATCH /store/{storeId}/manage/payout-methods/{methodId}": {
    summary: "Manage: Update Payout Method",
    description: "Store Owner or Admin. Updates account name, reference, active state, or default flag on a store payout method.",
  },
  "DELETE /store/{storeId}/manage/payout-methods/{methodId}": {
    summary: "Manage: Delete Payout Method",
    description: "Store Owner or Admin. Removes/deactivates a saved store payout method.",
  },
  "GET /store/{storeId}/manage/payouts": {
    summary: "Manage: List Payouts",
    description: "Store Owner, Accounting, or Admin. Lists withdrawal requests submitted for this store.",
  },
  "POST /store/{storeId}/manage/payouts": {
    summary: "Manage: Request Payout",
    description: "Store Owner or Admin. Requests a withdrawal from the store available balance and locks funds until approved, rejected, or paid.",
  },
};

const getEndpointDocs = (route: DiscoveredRoute): EndpointDoc => {
  const verb = route.method.toUpperCase();
  const key = `${verb} ${route.path}`;
  return (
    ENDPOINT_DOCS[key] || {
      summary: `${verb} ${route.path}`,
      description: "",
    }
  );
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
      const healthDocs = getEndpointDocs(route);
      paths[route.path][route.method] = {
        tags: [route.tag],
        summary: healthDocs.summary,
        description: healthDocs.description,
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

    const docs = getEndpointDocs(route);
    const op: Record<string, any> = {
      tags: [route.tag],
      summary: docs.summary,
      description: docs.description,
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
      .map((name) => ({
        name,
        ...(TAG_DESCRIPTIONS[name] ? { description: TAG_DESCRIPTIONS[name] } : {}),
      })),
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
