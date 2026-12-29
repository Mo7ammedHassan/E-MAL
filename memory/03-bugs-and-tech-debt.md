# E-Mall Functional Bugs, Performance Issues & Tech Debt

> Last audited: **2026-12-29**  
> All findings below are verified against the live codebase with exact relative file paths and line numbers.

---

## 1. Order, Payment & Delivery Bugs (`src/apis/order/`)

1. **Zero state guards on store order updates** — `src/apis/order/services/update-order-store-status.service.ts:28-124`
   - Store owners can mutate `storeSection.status` and `missingItems` in ANY lifecycle state — including `delivered`, `out_for_delivery`, `cancelled`, or after online payment is `paid`.
   - Flipping `ready -> rejected` after payment or rider assignment pulls `orderStatus` backward to `waiting_customer_decision` (because `rejected` beats `assigned`/`collecting` in `deriveOrderStatus`). Accepting partial then lowers `totals.grandTotal` below what the customer already paid online with **no partial refund logic**.
2. **`deriveOrderStatus` precedence bugs & confusing naming** — `src/apis/order/services/recompute-order-status.service.ts:7-38`
   - Does not guard `delivery.status === "assigned"` or `"collecting"` (`L12-34`); a late store rejection or `payment.failed` webhook regresses `orderStatus` so the order disappears from `GET /delivery/orders` while a rider is mid-collection.
   - Backwards state naming (`L36-37`): all stores `pending` -> `orderStatus: "pending"`; once any store starts preparing -> `"waiting_store_acceptance"`.
   - Dead export: `recomputeOrderStatus` (`L51-58`) is never called.
   - Schema mismatch: `IMissingOrderItem.itemId` (`order.model.ts:75`, read in `accept-partial-order.service.ts:17`) does not exist in `MissingOrderItemSchema` (`order.model.ts:238-254`).
3. **Full store rejection (via `rejectionReason` without `missingItems`) is completely broken**
   - `update-order-store-status.service.ts:56-65` allows rejecting with `rejectionReason` alone and empty `missingItems`.
   - `notifyMissingItems` (`src/apis/notifications/services/notify-order-event.service.ts:126-130`) returns early when `order.missingItems.length === 0` — **customer is never notified**.
   - `acceptPartialOrder` (`src/apis/order/services/accept-partial-order.service.ts:16-35`) removes 0 items when `missingItemIds` is empty and resets the rejected store back to `pending` with all its rejected items intact!
   - `acceptPartialOrder` also never calls `notifyOrderEvent` if remaining stores are all `ready`.
4. **Cancellation gaps** — `src/apis/order/services/cancel-order.service.ts:24-30`
   - Blocks cancelling only `["collecting", "on_the_way"]` (and `"delivered"`), NOT `"assigned"` — leaving `delivery.status: "assigned"` and `delivery.riderId` orphaned with no rider notification.
   - Fake DB-only refund (`L28-30`): sets `payment.status = "refunded"` without calling any payment gateway refund API.
5. **Payment & webhook state-machine bugs**
   - `handle-payment-webhook.service.ts:20-32`: `payment.succeeded` overwrites `cancelled`/`refunded` orders or marks orders paid before `waiting_payment`; `payment.failed` overwrites already `paid`/`delivered` orders; `payment.refunded` does not require `payment.status === "paid"`.
   - **COD orders are never marked `paid`**: `update-order-delivery-status.service.ts:57-61` sets `delivery.status = "delivered"` without updating `payment.status` for COD orders.
   - **No rider reassignment/unassign path**: `allowedTransitions.assigned` (`update-order-delivery-status.service.ts:18`) only permits `["collecting"]`.
   - `create-payment-intent.service.ts:32-41` is a stub and does not persist `paymentIntentId` on `Order`.
6. **Checkout integrity bugs** — `src/apis/order/services/create-order.service.ts`
   - `L59-61`: queries `Store.find({ _id: { $in: storeIds } })` without `isActive: true` (stores default to `isActive: false`), letting customers order from unapproved/inactive stores.
   - `L73-76`: checks `Number.isFinite(quantity) && quantity >= 1` but omits `Number.isInteger(quantity)`.
   - `L150`: hardcodes `deliveryFee: 0`.
   - `L156-159`: `order.save()` and `cart.save()` run **without a MongoDB transaction** (failure leaves order created with non-empty cart).
   - No `stock` check/decrement/restore anywhere; `Product.salesCount` (`products-and-variants.model.ts:102`) is never incremented.
7. **Concurrent update race conditions (Lost Updates)** — `src/apis/order/models/order.model.ts:357-360`
   - `optimisticConcurrency: true` is not enabled and mutations use read-modify-`save()`.
   - Enables duplicate checkout from same cart, multi-store lost updates when 2 stores update concurrently, dual-rider assignment race, and cross-actor overwrites (`cancel` vs `collect` vs `webhook` vs `storeUpdate`).
8. **Floating-point currency math, missing lifecycle timestamps & inconsistent response mapping**
   - Uses raw JS IEEE-754 floats for `quantity * unitPrice` and totals (`order.model.ts:371-372,395`, `create-order.service.ts:121`).
   - Only `createdAt`/`updatedAt` exist — no `paidAt`, `assignedAt`, `collectedAt`, `deliveredAt`, `cancelledAt`, or `statusHistory`.
   - Order read services use `mapOrderResponse` (strips `userId`), while mutation services (`create-order`, `accept-partial`, `cancel`, `create-payment-intent`, `handle-payment-webhook`, `update-order-delivery-status`) return raw `order.toObject()` exposing `userId` and `__v`. `updateOrderStoreStatus` returns `Promise<void>`.

---

## 2. Auth, User, Notifications & Core Bugs

1. **Store owners NEVER receive order notifications** — `src/apis/notifications/services/notify-order-event.service.ts:79-88,172-182`
   - Passes `recipientId: String(storeId)` (a `Store._id`) instead of the store owner's `User._id` (`store.ownerId`). Notifications are persisted to a non-existent user ID and never delivered over Socket.IO.
2. **Static cookie `expires` frozen at server startup** — `src/options/cookie-options.ts:4-9`
   - `expires: new Date(Date.now() + +environment.REFRESH_TOKEN_EXPIRES)` runs once at module load. After 15 days of uptime, every newly issued `refreshToken` cookie is already expired! Replace with `maxAge` (or a factory function). Also `logout.controller.ts:19` passes `expires` to `res.clearCookie` (deprecated in Express 5).
3. **`change-password` creates an orphaned session & triggers reuse lockout** — `src/apis/user/services/change-password.service.ts:43-62`, `src/apis/user/controller/change-password.controller.ts:18-28`
   - Revokes all old sessions, creates a new `LoginSession` and `{ token, refreshToken }`, then **discards both tokens** and returns `true`. Next `/auth/refresh` with old cookie triggers reuse detection and revokes even the new session.
   - Throws `401` instead of `400` for validation errors (`L29,33`), and controller throws plain `new Error(...)` (`L18,26`) -> HTTP `500` in prod.
4. **Same-second token generation crashes with `E11000`** — `src/utils/generate-token.ts:3-8`, `src/apis/auth/models/loginSession.model.ts:12-16`
   - Missing `jti` (unique nonce) means two logins or login+refresh within the same second produce an identical refresh token hash and hit the unique index.
   - In `refresh.service.ts:23-70`, session revocation and new session creation aren't wrapped in a transaction.
5. **Production error handler crashes on duplicate key & mishandles `ZodError`** — `src/middlewares/global-error-handling.middleware.ts:201-230`
   - `handleDuplicateFieldsDB` calls `err.errmsg.match(...)[0]`, crashing with `TypeError` on MongoDB driver v7 / Mongoose v9 (`err.errmsg` often `undefined`, or match is `null`).
   - Does not handle `ZodError`, turning manual `schema.parse()` errors (`get-notifications.controller.ts:15`, `list-products.controller.ts:11`, `src/apis/store/products/controllers/*.ts`) into HTTP `500` in prod.
   - Checks raw `process.env.NODE_ENV === "development"` instead of `environment.NODE_ENV`.
6. **Double-nested `count` in `GET /notifications/unread-count`** — `src/apis/notifications/controllers/get-unread-count.controller.ts:14-15`, `get-unread-count.service.ts:12`
   - Returns `{ status: "success", data: { count: { count: N } } }`.
7. **`VerifyTokens` collisions & missing TTL index** — `src/apis/auth/models/verify-tokens.model.ts:27-45`, `src/apis/auth/services/token.service.ts:43`
   - `token` has `unique: true` (two users getting the same 6-digit OTP collide with `E11000`).
   - No TTL index on `expiresAt` (expired tokens accumulate forever).
   - `token.service.ts:43` passes `isUsed: false` instead of `used: false`.
8. **Broken password-reset link & CWD-dependent template reads** — `src/apis/auth/services/email-forgot-password.service.ts:7-12`, `email-send-code-verifcation.service.ts:19-22`
   - `resetUrl` points to backend `POST` route `${BASE_URL}/auth/reset-password/${token}` (clicking link sends `GET` -> 404). Reads `process.env.BASE_URL` directly instead of `environment.BASE_URL`.
   - Reads HTML templates from `"./src/apis/auth/templates/..."` relative to `process.cwd()` (breaks when compiled to `dist/` — use `path.join(__dirname, "../templates/...")`).
9. **Deactivated account reactivation is impossible** — `src/apis/auth/services/reset-password.service.ts:28`
   - Error messages tell deactivated users to reset password to reactivate, but `reset-password.service.ts` never sets `isActive: true`.
10. **`response-mappers.ts` corrupts unpopulated `ObjectId`s, populated `storeId`, and Mongoose Documents** — `src/utils/response-mappers.ts:3-38,173-260`
    - `toCategoryRef`, `toStoreRef`, `toUserRef`, `toProductRef` only check `typeof x === "object"`; an unpopulated `ObjectId` passes this check, deleting `*Id` and emitting `{}` (`{ _id: undefined, name: undefined, ... }`).
    - `mapStoreOrderResponse` (`L234,255`) compares `String(s.storeId) === String(storeId)`, failing if `storeId` is populated.
    - Spreads `{ ...doc }` without calling `.toObject()` when passed a Mongoose document.
    - `mapOrderResponse` (`L173-191`) only maps top-level `userId`, leaving `stores[].storeId` and `stores[].items[].productId` unmapped.
11. **`createSlugFromName` breaks Arabic/non-ASCII names** — `src/utils/create-slug-from-name.ts:7`
    - `.replace(/[^a-z0-9-]/g, "")` strips all non-ASCII letters, turning Arabic names into `""`.
12. **Minor auth/infra bugs**:
    - `register.service.ts:75,85`: `sessionDb.endSession()` not awaited / not in `finally`.
    - `register.controller.ts:30` returns `200`, `login.controller.ts:25` returns `201` (swapped).
    - `email-verification.controller.ts:11` returns `401` for missing body fields (should be `400`).
    - `authentication.ts:12,23`: `startsWith("Bearer")` lacks trailing space; invalid `decoded.id` causes `BSONError` 500 instead of 401.
    - `mark-as-read.service.ts:14-18`: overwrites `readAt` even when already read; controller discards updated notification.
    - `reset-password.service.ts:30-32`: redundant `markTokenUsed` immediately before `deleteOne()`.
    - `logout.controller.ts:14,21` returns bare strings; `authorized.ts:10,13` omits `status: "fail"`.

---

## 3. Store, Products, Categories, Cart, Wishlist & Address Bugs

### 3.1 `src/apis/store/`
- **Route shadowing**: `GET /:storeId` (`store.router.ts:48`) is registered BEFORE `GET /my-store` (`L61`) -> `GET /store/my-store` is completely unreachable (fails with `400 Invalid storeId`).
- **Delete store always returns 404**: Route defines `:storeId` (`store.router.ts:82`), but `delete-store.controller.ts:50` reads `req.params.id` (`undefined`). Also `hardDeleteStore` (`delete-store.service.ts:48-68`) only soft-deletes via `deletedAt` with **zero cascade** (doesn't deactivate products, clean carts/wishlists, handle open orders, or revert owner role).
- **Admin locked out of store management**: `ensure-store-for-owner.util.ts:9-25` and `dashboard.controller.ts:14-18` ignore `req.user.role === Role.ADMIN`.
- **Admin demoted on store creation + unawaited save**: `create-sotre.service.ts:61-62` unconditionally executes `user.role = Role.OWNER; user.save();` (no `await`).
- **`GET /store/admin` filter completely broken**: `get-all-stores.service.ts:32-38` makes `filterByActive === false` dead code and calls `Store.find()` without passing `query`.
- **Dead admin branch on `GET /store/category/:categoryId`**: `get-stores-by-category.controller.ts:22-30` checks `req.user.role === Role.ADMIN`, but `store.router.ts:41` has no `authorized` middleware.
- **Dashboard ignores `:storeId` & stats are inaccurate**: `dashboard.controller.ts:14-18` queries `Store.findOne({ ownerId: user.id })`; `store-stats.service.ts:66-79` counts `cancelled`, `rejected`, and `failed`/unpaid orders in `bestSelling`.
- **Store order responses wipe `item.productId` to `product: {}`**: `get-my-order.service.ts:22-27` and `get-my-orders.service.ts:19-24` don't populate `stores.items.productId`, triggering the `response-mappers.ts` unpopulated `ObjectId` bug. Also still run an unnecessary `.populate("userId", "name email")`.
- **Unmounted handlers**: `softDeleteStoreHandler` and `getMyStoreHandler` are imported in `store.router.ts:6,13` but never mounted.

### 3.2 `src/apis/products-and-variants/` & `src/apis/store/products/`
- **`Product.images` missing from Mongoose schema**: `products-and-variants.model.ts:69-104` has no `images` field, yet validations/services/mappers read and write it — Mongoose strict mode silently strips it.
- **`?isActive=false` coerced to `true`**: `store-product.validation.ts:111` uses `z.coerce.boolean().optional()` (`Boolean("false") === true`).
- **Sale-price edge cases & inconsistencies**:
  - `resolve-variant-price.util.ts:15-37`: missing/null/invalid `saleStartAt`/`saleEndAt` still returns `true` (permanent sale); `salePrice === price` passes validation (`>`) but is treated as inactive (`>=`).
  - `product.service.ts:133-140,245-248`: `minPrice`/`maxPrice` and `price-asc`/`price-desc` ignore active `salePrice`.
  - `product.service.ts:391`: `getProductBySlug` omits pricing decoration (`isSaleActive`, `currentPrice`).
  - `get-product-by-slug.controller.ts:14` only reads `req.query.storeId` (ignores `shopId` mentioned in error message at `product.service.ts:386`).
- **`createStoreProduct` & `updateMyStoreProduct` bugs**:
  - `create-store-product.service.ts:28` ignores `body.slug`.
  - `normalize-variants-for-create.util.ts:13-37` strips `_id` and generates new IDs, so passing `defaultVariantId` on create always fails with `400`.
  - `normalize-variants-for-update.util.ts:29-42` reuses `currentDefaultVariantId` when replacing `variants`, failing if the old ID isn't preserved.
  - Case-sensitivity mismatch on SKU uniqueness (`.toLowerCase()` in utils vs case-sensitive DB checks/index).
- **Product delete is a hard delete**: `delete-my-store-product.service.ts:9,19` comment says soft-delete, code calls `Product.findOneAndDelete(...)` with no cart/wishlist cascade.
- **Fragmented/duplicate modules**: `products-and-variants/` and `store/products/` share the `Product` model; `get-product-by-filters.service.ts` is an unused duplicate; `createVariantSchema` / `updateProductSchema` in `product.validation.ts:61-75` are unused duplicates.

### 3.3 `src/apis/category/`
- **Usage check broken -> deletes in-use categories**: `category.service.ts:180-188` calls `require("../../product/models/product.model")` (wrong path), swallows `MODULE_NOT_FOUND`, and returns `{ productCount: 0, storeCount: 0 }`. `DELETE /categories/:id` (`L217-227`) therefore deletes categories actively used by products, stores, and child categories (children aren't checked).
- **`POST /categories/:id/replace` is an unimplemented stub** (`category.service.ts:131-168`): validates both categories exist and performs 0 DB writes.
- **Circular hierarchy allowed** (`category.service.ts:111-118`): doesn't block self-parent or descendant cycles.
- **Empty dead file**: `src/apis/category/services/create-category.service.ts` (0 bytes).

### 3.4 `src/apis/cart/` & `src/apis/wish-list/`
- **`GET /cart` emits `user: {}` and `store: {}`**: `get-user-cart.service.ts:12-22` commented out `.populate(...)`, hitting the `response-mappers.ts` unpopulated `ObjectId` bug.
- **Cannot decrease deactivated/deleted cart items**: `decrease-cart-item.service.ts:24` calls `findVariant(variantId)` requiring `Product.isActive: true`.
- **Stale store items remain priceable in cart**: `attach-cart-pricing.util.ts:43-57` doesn't check `Store.isActive`/`Store.deletedAt`.
- **Wasted aggregation on cart mutations**: `add-cart-item`, `decrease-cart-item`, `remove-cart-item` run `attachCartPricing(cart)` whose result controllers discard.
- **Inconsistent cart paths**: `/item` and `/item/:variantId` vs `/items/:variantId/decrease` (`cart.router.ts:20-25`).
- **Wishlist**: `get-wishlist.service.ts:9-22` returns `product: null`/`store: null` for deleted/inactive items without pricing/variant info; `wish-list.model.ts:12-28` lacks `{ timestamps: true }` on subdocs; `findVariant.util.ts` duplicates `cart/services/selectVariant.util.ts`; `get-wish-list-by-id.service.ts` is unused.

### 3.5 `src/apis/address/`
- **Inverted toggle logic in `setDefaultAddress`** — `src/apis/address/services/set-default-address.service.ts:17-19`: sending `{ isDefault: true }` on an already-default address flips it to `false` (and vice versa).
- **Non-atomic default switching & max-address race**: `create-address.service.ts:16-48` and `set-default-address.service.ts:21-29` run `updateMany` + `create`/`save` outside a transaction (risking zero defaults or `E11000` on partial unique index), and `countDocuments` -> `create` can exceed `MAX_ADDRESSES_PER_USER` (10).
- **Uniqueness ignores `city` and case**: `address.model.ts:58` indexes `{ userId, street, distanceMark }` without `city`.
- **Deleting default leaves no fallback default**: `delete-address.service.ts:4-10`.

---

## 4. Database Indexes & Performance Bottlenecks

- **Severe `GET /products?sort=best-selling` bottleneck**: `src/apis/products-and-variants/services/product.service.ts:217-241` executes an unindexed `$lookup` on `orders` + double `$unwind` (`$stores`, `$stores.items`) **before** `$skip`/`$limit`, despite `Product.salesCount` existing.
- **Full collection scans in store dashboard**: `src/apis/store/services/store-stats.service.ts:34-36,52-54,67-69` runs `$unwind` before `$match` on `Cart`, `WishList`, and `Order`.
- **Missing / misconfigured indexes**:
  - `Store` (`store.model.ts`): **0 indexes** — needs `{ ownerId: 1, deletedAt: 1 }`, `{ categoryId: 1, isActive: 1, deletedAt: 1 }`, `{ isActive: 1, deletedAt: 1, name: 1 }`, partial unique `{ name: 1 }`.
  - `Category` (`category.model.ts`): **0 indexes** — needs unique `{ slug: 1 }`, unique case-insensitive `{ name: 1 }`, `{ parentId: 1 }`.
  - `WishList` (`wish-list.model.ts`): **0 indexes** — needs unique `{ userId: 1 }`, `{ "items.storeId": 1 }`. (Note: `ref: "Variant"` at `L21` references non-existent model.)
  - `Cart` (`cart.model.ts:56`): `{ userId: 1 }` is **NOT `unique: true`** (allows duplicate carts per user); missing `{ "items.storeId": 1 }`. (`ref: "Variant"` at `L26` references non-existent model.)
  - `Product` (`products-and-variants.model.ts:109-118`): missing `{ storeId: 1, isActive: 1, createdAt: -1 }`, `{ isActive: 1, createdAt: -1 }`, `{ "variants._id": 1, isActive: 1 }`, and text index on `name`/`description`.
  - `Order` (`order.model.ts:398-401`): missing `{ orderStatus: 1, "delivery.status": 1, createdAt: -1 }` and `{ "delivery.riderId": 1, orderStatus: 1, createdAt: -1 }` for `GET /delivery/orders`.
  - `VerifyTokens` (`verify-tokens.model.ts`): missing TTL index on `expiresAt`.
- **Missing pagination**: `GET /orders`, `GET /delivery/orders`, `GET /store`, `GET /store/admin`, `GET /categories`, `GET /notifications/unread`.
- **Redundant queries & inline notification loops**:
  - `delivery-actions.service.ts:67-93` fetches `Order.findById` **twice** per `collect`/`start`/`deliver` call.
  - `get-store-by-id.service.ts:11` populates `ownerId` even though `mapStoreResponse` discards it.
  - `notifyOrderCreated`/`notifyOrderCancelled` (`notify-order-event.service.ts:79-89,172-182`) await `createNotification` sequentially in a `for` loop inline on the HTTP path.

---

## 5. DevOps, Git, Docs & Repo Hygiene

- **Git backup risk**: Only **1 initial commit** (`15c1735`) exists; the entire active `src/` tree is uncommitted (with many deleted legacy files from old structure in working tree).
- **Build & scripts**:
  - `package.json` has **no** `dev`, `build`, `start`, `lint`, or `test` scripts.
  - `typescript` and `@types/*` are placed in `dependencies` instead of `devDependencies`.
  - `tsconfig.json` has `rootDir` and `outDir` commented out.
  - `src/db-connect.ts` is not awaited before `server.listen()` in `src/app.ts:25,50` and does not exit/fail on connection error.
- **Documentation drift & duplicates**:
  - Duplicate folders: `generated docs/api-docs.docx` (Notifications only) vs `generated-docs/` (`api-docs.md`, `api-docs.docx`, `api-docs.pdf` — missing `/notifications` and `/user`, lists non-existent `DELETE /products/:id`, stale auth/store-order notes).
  - `swagger/e-mall.openapi.json` & `swagger/output.json`: hardcoded concrete IDs/tokens/PII in paths, missing 5 mounted routers (`/products`, `/orders`, `/delivery`, `/payments`, `/notifications`), stale paths (`/auth/change-password`, `/cart/item/:id/decrease`, `DELETE /store/:id`), `swagger-docs.ts:10` hardcodes port `4000`, `swagger/convert.js:6-11` blindly deletes every `headers` key.
- **Dead/unused files & clutter**:
  - `un-used-functions/verify-token.controller.ts` & `verify-token.service.ts` (commented out)
  - `src/apis/category/services/create-category.service.ts` (0 bytes)
  - `src/apis/products-and-variants/services/get-product-by-filters.service.ts` (unused duplicate)
  - `src/apis/auth/services/logoutAllDevices.service.ts` (unwired)
  - `src/utils/replace-variable.ts` (unused, unescaped regex)
  - `src/apis/notifications/services/notification.service.ts` (1-line unused re-export)
  - `src/socket/socket.server.ts:55` (`getSocketServerInstance` unused)
  - `src/apis/notifications/constants/notification.constants.ts:34-94` (`NotificationEventDefinitions` unused) & `order-notification.constants.ts:10-12,23` (constants not in schema enum)
  - `src/middlewares/global-error-handling.middleware.ts:1-162` (commented-out old handler)
  - `src/apis/store/services/get-cart-products-count.service.ts`, `get-wishlist-products-count.service.ts`, `get-wish-list-by-id.service.ts`
  - `tsc-output.txt` (0 bytes), `clone.t` (has trailing `;` on `TOKEN_EXPIRES=15m;`)
  - Leftover `console.log` in `create-store.controller.ts:13`, `get-all-stores.service.ts:43`, `email-send-code-verifcation.service.ts:30-31`
- **Cross-domain coupling**: 7 files in `src/apis/notifications/services/` import `toObjectId` from `../../store/products/services/shared/to-object-id.util` instead of `src/utils/`.
- **Typos & inconsistent types**:
  - `src/apis/store/services/create-sotre.service.ts` (`sotre`)
  - `src/apis/auth/services/email-send-code-verifcation.service.ts` (`verifcation`)
  - `ISore` (`store.model.ts:3`), `ICarTItems` (`cart.model.ts:3`)
  - `IResponseUser.id` typed as `number` (`register.types.ts:2`, `login.types.ts:2`)
  - Unused `import { create } from "domain"` (`get-store-by-id.controller.ts:3`)
  - Copy-pasted `"Category name is required"` messages in `create-store.validation.ts:8,9,32,33`
  - Copy-pasted `req.body` comments in `validate-params.middleware.ts:7,17`
