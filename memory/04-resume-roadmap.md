# E-Mall Resume Roadmap & Open Product Decisions

> Last updated: **2026-12-29**  
> Ordered checklist to safely resume development after the full audit. Cross-reference findings in `01-business-rules-and-gaps.md`, `02-security-audit.md`, and `03-bugs-and-tech-debt.md`.

---

## Phase 0 — Repo Safety & Hygiene (Do First)

- [ ] Remove dead clutter: `un-used-functions/`, `tsc-output.txt`, empty `src/apis/category/services/create-category.service.ts`, duplicate `get-product-by-filters.service.ts`, and merge `generated docs/` into `generated-docs/`.
- [ ] Scrub all hardcoded personal PII, passwords, ObjectIds, and reset tokens from `swagger/e-mall.openapi.json` and `swagger/output.json` (and rotate any affected real credentials).
- [ ] Fix `clone.t` (remove trailing `;` on `TOKEN_EXPIRES`) or rename to `.env.example`.
- [ ] Update `package.json`: add `dev`, `build`, `start`, `typecheck`, `test` scripts; move `typescript` and `@types/*` to `devDependencies`.
- [ ] Update `tsconfig.json`: uncomment/configure `rootDir: "./src"` and `outDir: "./dist"`.
- [ ] Await `connectDB()` before `server.listen()` in `src/app.ts` and fail fast if `MONGODB_URI` or critical secrets are missing.
- [ ] Create a clean baseline Git commit so active `src/` work is safely versioned (remove legacy deleted root `auth/` files cleanly from index).

---

## Phase 1 — P0 Security & Core Bug Fixes

### 1A. Auth, Middleware & Core Infrastructure
- [ ] **Cross-user OTP bypass**: Enforce `code.userId === user._id` in `email-verification.service.ts:16-24`.
- [ ] **Secrets & JWT hardening**: Remove `"secret-key"` fallbacks in `environment.ts`; require distinct secrets + `TOKEN_HASH_SECRET`; add `type: "access" | "refresh"` and unique `jti` in `generate-token.ts`; pin `algorithms: ["HS256"]` in `jwt-verification.ts`.
- [ ] **OTP & Logging**: Replace `Math.random()` with `crypto.randomInt(100000, 1000000)`, use HMAC-SHA256 instead of unkeyed SHA-256, remove `unique: true` on `VerifyTokens.token`, add TTL index on `expiresAt`, fix `isUsed` -> `used`, and remove `console.log` of OTP emails.
- [ ] **Rate Limiting & Proxy**: Re-enable `authSensitiveLimiter` on all `/auth/*` and `/user/change-password` routes, add limits on `/orders`, `/delivery`, `/payments`, and configure `app.set("trust proxy", ...)`.
- [ ] **Active/Deleted User Enforcement**: Check `isActive: true` and `deletedAt: null` in `authentication.ts`, `refresh.service.ts`, and `socket.server.ts`; enforce `passwordChangedAt` vs `decoded.iat`.
- [ ] **Refresh & Cookie**: Replace static `expires` with dynamic `maxAge` in `cookie-options.ts`; verify JWT signature and `session.expiresAt > new Date()` in `refresh.service.ts`; wrap rotation in a transaction.
- [ ] **Password Flows**: Wire `logoutAllDevices` into `reset-password.service.ts` (atomic token consumption, invalidate prior reset tokens, fix frontend reset link & template paths using `path.join(__dirname, ...)`). Fix `change-password` to return new tokens + set new refresh cookie. Change `GET /auth/logout` to `POST /auth/logout`.
- [ ] **Express 5 / Mongoose 9 Compatibility**: Fix `xss.ts` (skip password fields, don't mutate `req.query` getter or app-level `req.params`), remove `quickValidate` in favor of route-level Zod middlewares, fix `handleDuplicateFieldsDB` (use `err.keyValue`, not `err.errmsg.match`), and add `ZodError` handling in `global-error-handling.middleware.ts`.
- [ ] **CORS & Swagger**: Add explicit `CORS_ORIGINS` allowlist to Express and Socket.IO; gate `/api-docs` behind `NODE_ENV !== "production"` (or admin auth).
- [ ] **Notifications**: Fix `recipientId` for store owners (`store.ownerId` instead of `storeId`) in `notify-order-event.service.ts`; fix double-nested `count` in `get-unread-count.controller.ts`; move shared `toObjectId` to `src/utils/`.
- [ ] **Response Mappers & Slugs**: Guard `to*Ref` helpers in `response-mappers.ts` against unpopulated `ObjectId`s and handle `.toObject()` + populated `storeId`; update `createSlugFromName` to preserve Arabic/Unicode characters (or transliterate).

### 1B. Store, Products, Categories, Cart & Address
- [ ] Fix route shadowing: move `GET /store/my-store` above `GET /store/:storeId` in `store.router.ts`.
- [ ] Fix `DELETE /store/:storeId/manage/delete`: read `req.params.storeId` instead of `req.params.id`; implement cascade handling for products/carts/wishlists/open orders.
- [ ] Allow `Role.ADMIN` in `ensureStoreForOwner` and `dashboard.controller.ts` (read `:storeId`); prevent `create-store` from demoting admins and `await user.save()`.
- [ ] Add strict Zod validation to `PATCH /store/:storeId/manage/settings` (block NoSQL injection) and restrict `isActive` toggling to `Role.ADMIN`.
- [ ] Fix `GET /store/admin` filter (`Store.find(query)`) and `GET /store/:storeId` / `GET /products*` filtering by parent `Store.isActive: true, deletedAt: null`.
- [ ] Escape regex metacharacters on all search queries (`product.service.ts`, `list-store-products-public`, `list-my-store-products`, `category.service.ts`).
- [ ] Add `images` field to `productSchema`; fix `?isActive=false` boolean parsing in `store-product.validation.ts:111`; fix `saleStartAt`/`saleEndAt` guards; align `minPrice`/`maxPrice`/`price-asc`/`price-desc` with `salePrice`; decorate `getProductBySlug`.
- [ ] Fix `checkCategoryUsage` import path (`../../products-and-variants/model/products-and-variants.model`), check child categories, block circular `parentId`, protect `GET /categories/:id/usage` with Admin auth, and implement `POST /categories/:id/replace` (or remove until needed).
- [ ] Fix `GET /cart` populates (or mapper) so `user` and `store` aren't `{}`; allow decreasing deactivated cart items; fix `setDefaultAddress` inverted toggle logic and wrap default-address switching in a transaction.
- [ ] Replace `GET /products?sort=best-selling` unindexed `$lookup` with indexed `salesCount` sort; fix `$unwind`-before-`$match` in `store-stats.service.ts` and exclude cancelled/rejected/unpaid orders from `bestSelling`.
- [ ] Add missing MongoDB indexes (`Store`, `Category`, `WishList`, unique `Cart.userId`, `Product`, `Order`, `VerifyTokens` TTL).

### 1C. Order, Delivery & Payment Integrity
- [ ] Add MongoDB transaction in `createOrder` (order creation + cart clearing + idempotency).
- [ ] Enable `optimisticConcurrency: true` on `OrderSchema` and use atomic conditional updates for `assign`, store section updates, `accept-partial`, `cancel`, and webhook processing.
- [ ] Add lifecycle state guards on `updateOrderStoreStatus` (block edits on `cancelled`, `delivered`, `out_for_delivery`, and guard post-payment / post-assignment rejections).
- [ ] Fix `deriveOrderStatus` precedence so `delivery.status === "assigned" | "collecting"` cannot regress backward to `waiting_customer_decision` / `waiting_payment`.
- [ ] Fix full store rejection (without `missingItems`) in both `notifyMissingItems` and `acceptPartialOrder` (remove all items of a fully-rejected store instead of resetting it to `pending`).
- [ ] Guard `cancelOrder` against `delivery.status === "assigned"` (or explicitly unassign and notify rider).
- [ ] Require `Store.isActive: true` and `Number.isInteger(quantity)` in `createOrder`.
- [ ] Mark COD orders `payment.status = "paid"` upon delivery (linked to rider cash liability ledger in Phase 2).
- [ ] Add rider validation on admin `assign` (`role: Role.FULFILLMENT`) and add admin reassignment endpoint; mask customer PII in `GET /delivery/orders` until assigned; eliminate double `Order.findById` calls.
- [ ] Standardize ObjectId param validation and `mapOrderResponse` usage across all mutation endpoints; remove `order` PII dump from webhook response.
- [ ] Stop using raw floats for money: store integer minor units (piasters/cents) or enforce consistent rounding helpers.

---

## Phase 2 — P1 Financial & Operational Core (Main Marketplace Value)

### 2A. Wallet, Escrow, Money Splitting & Accounting Blueprint
- [ ] **Main / Platform Escrow Wallet**: Holds incoming online payments and tracks platform commission revenue & delivery fee revenue.
- [ ] **Store Wallets** (one per `storeId`): Tracks `pendingBalance` (held until order completion/return window) and `availableBalance` (eligible for payout).
- [ ] **Immutable Double-Entry Ledger (`WalletTransaction`)**: Records every credit/debit/hold/release/commission/refund/payout/COD-settlement with `orderId`, `paymentId`, `idempotencyKey`, `balanceBefore`, `balanceAfter`, `type`, `actorId`, `createdAt`.
- [ ] **Commission Rules**: Configurable `commissionRate` (global default + optional per-store/per-category override) calculated server-side and snapshotted onto order/splits at payment/settlement.
- [ ] **`PayoutMethod`** (from `drawio/e-mall.drawio`): Per-store payout destinations (`BANK`, `VODAFONE`, `ETISALAT`, `ORANGE`), `accountName`, `accountReference`, `isActive`.
- [ ] **`PayoutRequest` / Withdrawal Workflow** for `Role.ACCOUNTING`: Stores request withdrawal from `availableBalance` -> Accounting reviews/approves/marks paid with transfer reference -> Ledger entry finalized.
- [ ] **COD Rider Cash Settlement**: When rider delivers a COD order, record cash-in-hand liability on rider account; Accounting settles collected cash -> credits store wallets (minus commission) and platform delivery fee wallet.

### 2B. Inventory, Delivery Fees, Mall Identity & Real Payments
- [ ] **Inventory / Stock Management**: Add `stock` (and optional `reservedStock` / `trackInventory`) on `Variant`; atomic conditional decrement on order creation (inside transaction) and restoration on cancel/rejection; increment `salesCount` on completed orders.
- [ ] **Delivery Fee Engine**: Replace hardcoded `deliveryFee: 0` with configurable pricing rule (flat fee, zone/city, or per-store surcharge).
- [ ] **Mall Identity**: Add `store.floor` (from `drawio/e-mall.drawio`) — and `mallId` if expanding to multiple physical malls.
- [ ] **Real Payment Gateway Integration** (e.g., Kashier as in `drawio/e-mall.drawio`, or Paymob):
  - Separate `Payment` collection (`method`, `provider`, `transactionId`, `amount`, `currency`, `status`, `rawWebhookEventId`).
  - Capture raw body for HMAC webhook verification, enforce idempotency and exact amount/currency match, handle real gateway refunds (full and partial).
- [ ] **Order Audit Trail**: Add `paidAt`, `assignedAt`, `collectedAt`, `deliveredAt`, `cancelledAt` and/or `statusHistory[]`.

---

## Phase 3 — P2 Tests, Clean Docs & Deferred Features

- [ ] **Automated Integration Tests** (with `mongodb-memory-server` or test replica set for transactions):
  - Multi-store order creation + atomic cart clear + concurrent double-checkout protection.
  - Partial rejection, full single-store rejection, `accept-partial`, and cancel flows.
  - Online payment webhook signature/idempotency/state-guard tests.
  - Delivery linear state transitions, rider isolation, and COD settlement.
  - Wallet ledger invariants (sum of debits === sum of credits, idempotent release, commission split accuracy).
- [ ] **Regenerate OpenAPI / Swagger** cleanly covering all 12 mounted routers with proper `{param}` templates and `components.schemas` (delete drifted Postman export artifacts).
- [ ] **Deferred features from `drawio/e-mall.drawio`**:
  - `Rating` (store & product reviews)
  - `Report` (moderation complaints)
  - Guest cart/wishlist sessions (`isGuest`, `sessionToken`, `sessionId`)
  - Phone verification (`isPhoneVerified` OTP flow)
  - Multi-category products (`ProductCategory` / `categoryIds[]`)
  - Notification channels: Web Push & Email delivery from central notification service
  - Pagination on all list endpoints (`orders`, `delivery/orders`, `stores`, `categories`, `notifications/unread`)

---

## Open Product Decisions to Confirm Before Phase 2

1. **Single Mall vs Multi-Mall**: Is the platform for one physical mall first (`store.floor` only) or multiple malls (`Mall` collection + `store.mallId`)?
2. **Commission Model**: Fixed percentage globally, per-category, per-store override, or hybrid (percentage + flat fee)?
3. **Fund Release Trigger**: When does a store's `pendingBalance` move to `availableBalance` — immediately on `delivered`, or after a return/dispute window (e.g., 24–72 hours)?
4. **COD Policy**: Does the rider collect cash for the whole order and settle with the platform (`accounting`), and is there a max cash-in-hand limit per rider?
5. **Partial Rejection After Online Payment**: Keep the current rule ("pay only after all stores accept/ready"), or allow immediate payment with automatic partial refund?
6. **Payment Gateway**: Stick with **Kashier** (from `drawio/e-mall.drawio`) or switch to **Paymob** / another Egyptian gateway?
7. **Email Verification Policy**: Require verified email before login, or allow browsing/login and require verification only before checkout?
8. **Delivery Fee Rule**: Flat fee per order, city/zone table, or extra fee per additional store visited in the mall?
