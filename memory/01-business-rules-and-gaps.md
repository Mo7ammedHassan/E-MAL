# E-Mall Business Rules, Original Design & Gap Analysis

> Last audited: **2026-12-29**  
> Scope: Full comparison between live `src/` implementation, `drawio/e-mall.drawio`, and the project's core product vision (real physical mall marketplace with multi-store cart, wallet/escrow, and money splitting).

---

## 1. Current Implemented Business Rules (Verified in `src/`)

### 1.1 Roles
Defined in `src/apis/auth/models/user.model.ts`:
- `admin`: Platform administrator (intended full access; currently blocked from store management routes — see `memory/03-bugs-and-tech-debt.md`).
- `user`: Customer who browses stores/products, manages cart/wishlist/addresses, places orders, handles partial-order decisions, and pays.
- `owner`: Store owner who manages store settings, products/variants, and their own store slice inside orders.
- `fulfillment`: Delivery rider who views/collects/delivers multi-store orders.
- `accounting`: Defined in the `Role` enum (`user.model.ts:7`) but **completely unwired** — zero routes, models, or services use it.

### 1.2 Multi-Store Cart & Variant Model
- `Cart` (`src/apis/cart/models/cart.model.ts`) belongs to a single authenticated `userId` and stores `items[]` with `{ productId, variantId, storeId, quantity }`.
- A single cart can hold variants from **multiple stores** simultaneously.
- Dynamic pricing is resolved from the DB using `resolveVariantPrice(variant)` (`src/apis/products-and-variants/services/resolve-variant-price.util.ts`), respecting `salePrice` / `saleStartAt` / `saleEndAt`.

### 1.3 Multi-Store Snapshot Order Model
Defined in `src/apis/order/models/order.model.ts`:
- **Single-document, multi-store, snapshot-oriented schema**:
  - `userId`
  - `buyerSnapshot`: `{ name, phone, address: { street, city, distanceMark } }`
  - `stores[]`: `{ storeId, storeNameSnapshot, status, rejectionReason?, items[], subtotal }`
    - `items[]`: `{ productId, variantId, productNameSnapshot, variantSnapshot, quantity, unitPrice, totalPrice }`
  - `missingItems[]`: `{ storeId, orderItemId, reason }`
  - `orderStatus`: `pending | waiting_store_acceptance | waiting_customer_decision | waiting_payment | ready_for_delivery | out_for_delivery | delivered | cancelled`
  - `payment`: `{ method: "cod" | "online", status: "pending" | "paid" | "failed" | "refunded" }`
  - `delivery`: `{ riderId?, status: "none" | "assigned" | "collecting" | "on_the_way" | "delivered" }`
  - `totals`: `{ itemsTotal, deliveryFee, grandTotal }`
- **Server-authoritative pricing & snapshots**:
  - `POST /orders` (`src/apis/order/validations/create-order.validation.ts:3-6`) accepts only `{ addressId, paymentMethod }`.
  - Prices, totals, store names, product names, variant attributes, and buyer address are fetched and snapshotted server-side (`src/apis/order/services/create-order.service.ts:29-153`).
  - `OrderSchema.pre("validate")` (`src/apis/order/models/order.model.ts:363-396`) automatically recomputes `item.totalPrice`, `store.subtotal`, clears `rejectionReason` when `status !== "rejected"`, and recomputes `totals.itemsTotal`, `totals.deliveryFee = deliveryFee ?? 0`, and `totals.grandTotal = itemsTotal + deliveryFee`.
- **Cart clearing**: On order creation, `cart.items` is cleared (`create-order.service.ts:158-159`, currently outside a DB transaction).
- **Store isolation**: Store-facing order endpoints (`src/apis/store/services/get-my-orders.service.ts`, `get-my-order.service.ts`) filter by `stores.storeId` and use `toStoreScopedOrder` (`src/apis/order/services/order-shared.service.ts:75-94`) + `mapStoreOrderResponse` (`src/utils/response-mappers.ts:204-262`) so Store A cannot see Store B's items, buyer PII, payment status, or global totals.
  - **Gap identified (2026-12-29)**: `getMyOrders` currently returns one flat array with zero status tabs/filters, zero counts, zero pagination, and strips `orderStatus`/`delivery` completely — so a store owner cannot distinguish `ready` (waiting on counter) vs `picked_up` vs `delivered` vs `cancelled`. See **Batch 15B** in `memory/execution-backlog.md`.

### 1.4 Store Status Lifecycle & Derived Global `orderStatus`
- **Store section statuses**: `pending | preparing | ready | rejected` (`order.model.ts:5-10`).
- **Implicit rejection inference** (`src/apis/order/services/update-order-store-status.service.ts:46-50`): If `status` is omitted but `rejectionReason` or `missingItems` is sent, the backend infers `status = "rejected"`.
- **Derived `orderStatus` precedence** (`src/apis/order/services/recompute-order-status.service.ts:7-38`):
  1. `orderStatus === "cancelled"` -> `"cancelled"` (`L8-10`)
  2. `delivery.status === "delivered"` -> `"delivered"` (`L12-14`)
  3. `delivery.status === "on_the_way"` -> `"out_for_delivery"` (`L16-18`)
  4. `stores.some(s => s.status === "rejected")` -> `"waiting_customer_decision"` (`L20-22`)
  5. `allStoresReady` (`stores.length > 0 && stores.every(s => s.status === "ready")`) (`L24-34`):
     - `payment.method === "online" && payment.status !== "paid"` -> `"waiting_payment"` (`L29-31`)
     - Otherwise -> `"ready_for_delivery"` (`L33`)
  6. `stores.some(s => s.status !== "pending")` -> `"waiting_store_acceptance"`, else `"pending"` (`L36-37`).
  > Note: See `memory/03-bugs-and-tech-debt.md` for precedence bugs (`assigned`/`collecting` not guarded), backwards naming (`pending` vs `waiting_store_acceptance`), and missing store-side transition guards.

### 1.5 Partial Rejection, Customer Decision & Online Payment Timing
- **Rule**: If **any single store** marks its section `rejected` (e.g., missing item), the **entire order pauses** at `waiting_customer_decision`, even if all other stores are already `ready`.
- **Customer actions**:
  - `PATCH /orders/:orderId/accept-partial` (`src/apis/order/services/accept-partial-order.service.ts`): removes items listed in `order.missingItems`, resets remaining non-empty rejected stores back to `pending`, drops store sections with 0 items remaining (throws `409` if 0 stores remain), clears `missingItems`, recomputes `orderStatus` and totals.
  - `PATCH /orders/:orderId/cancel` (`src/apis/order/services/cancel-order.service.ts`): sets `orderStatus = "cancelled"` (currently blocked only for `collecting`/`on_the_way`/`delivered`, not `assigned`) and flips `online`+`paid` directly to `refunded` in DB.
- **Online payment timing**: Customers **do not pay at checkout**. They pay only **after all stores are `ready`** and `orderStatus` transitions to `waiting_payment` (`src/apis/order/services/create-payment-intent.service.ts:12-26`), reducing unnecessary refunds when items are unavailable.
- **Payment gateway state**: Currently a stub (`provider: "stub"`, mock `clientSecret`) + unauthenticated `POST /payments/webhook` accepting `payment.succeeded`, `payment.failed`, and `payment.refunded`.

### 1.6 Delivery (Fulfillment) Flow
- Routes under `/delivery/orders*` (`src/apis/order/router/delivery.router.ts:15`), protected by `authorized` + `isAuthorized(Role.FULFILLMENT, Role.ADMIN)`.
- Strict linear state machine (`src/apis/order/services/update-order-delivery-status.service.ts:16-22`):
  `none -> assigned -> collecting -> on_the_way -> delivered`.
- `assign` requires `deriveOrderStatus(order) === "ready_for_delivery"`; `collect`/`start`/`deliver` require `deriveOrderStatus` in `["ready_for_delivery", "out_for_delivery", "delivered"]` (`L30-41`).
- `ensureRiderCanAct` (`src/apis/order/services/delivery-actions.service.ts:31-48`) blocks Fulfillment Rider A from acting on an order assigned to Rider B (Admin bypasses).

### 1.7 Notification & Socket.IO Architecture
- Centralized under `src/apis/notifications/` and `src/socket/socket.server.ts`.
- Notifications are persisted to MongoDB (`Notification` model with `{ recipientId, title, message, type, entityType, entityId, isRead, readAt, timestamps }`) **before** real-time emission.
- Authenticated Socket.IO clients join a room named after their `userId` and receive `io.to(userId).emit("notification", notification)`.
- Notification failures are caught inside `notifyOrderEvent` so they don't break order mutations.
- *(Critical bug: store-targeted notifications currently send `storeId` instead of `store.ownerId` — see `memory/03-bugs-and-tech-debt.md`.)*

---

## 2. Original Design Extracted from `drawio/e-mall.drawio`

- **Structure**: 1 uncompressed tab (`Page-1`, `id="ev88_HxlP4DhzMhNqm7X"`, 243,594 bytes). Older autosave backup exists at `drawio/.$e-mall.drawio.bkp` (235,486 bytes).
- **Contents**: **22 entity tables**, **41 relationship edges**, and **7 enum value boxes** (no free-text business-rule prose notes).

### 2.1 All 22 Entities & Fields
1. **`user`**: `id`, `name`, `email`, `password`, `isEmailVerified`, `role`, `isActive`, `createdAt`, `updatedAt` (listed twice), `isPhoneVerified`
2. **`store`**: `id`, `vendorId` (FK -> `user.id`), `floor`, `logo`, `createdAt`, `updatedAt`, `openingTime`, `closingTime`, `categoryId` (FK -> `Category.id`), `deletedAt`
3. **`product`**: `id`, `name`, `price`, `discount`, `mainImage`, `images`, `brand`, `storeId` (FK -> `store.id`), `isAvailable`, `createdAt`, `updatedAt`
4. **`ProductVariant`**: `id`, `productId`, `size`, `color`, `price`, `image`, `isAvailable`, `slug`, `createdAt`, `UpdatedAt`
5. **`Category`**: `id`, `name`, `parentId` (FK -> `Category.id`), `createdAt`, `updatedAt`, `slug`
6. **`ProductCategory`**: `id`, `productId`, `categoryId` (many-to-many join table)
7. **`Address`**: `id`, `street`, `distinctiveMark`, `city`, `updatedAt`, `createdAt`, `userId`, `isDefault`, `phone`, `notes`
8. **`LoginSession`**: `id`, `refreshToken`, `expireAt`, `userId`, `createdAt`, `revokedAt`, `isGuest`, `sessionToken`
9. **`VerificationCodes`**: `id`, `code`, `isVerified`, `expireAt`, `type`, `resendCount`, `userId`, `createdAt`
10. **`Cart`**: `id`, `userId`, `createdAt`, `sessionId`
11. **`CartItems`**: `id`, `productId`, `quantity`, `cartId`, `storeId`, `subtotal`
12. **`WishList`**: `id`, `userId`, `createdAt`, `sessionId`
13. **`WishListItems`**: `id`, `productId`, `wishListID`, `createdAt`
14. **`Order`**: `id`, `userId`, `status`, `totalAmount`, `createdAt`, `updatedAt`, `fulfillmentStatus`, `shippingAddress`
15. **`OrederItems`** *(spelling in diagram)*: `id`, `orderId`, `productId`, `quantity`, `priceAtPurchase`, `createdAt`, `storeId`, `subtotal`
16. **`shippingAddress`**: `distinctiveMark`, `street`, `city`
17. **`Payment`**: `id`, `method`, `amount`, `status`, `phoneNumber`, `transactionId`, `orderId`, `createdAt`
18. **`paymentSplits`**: `id`, `paymentId` (FK -> `Payment.id`), `storeId` (FK -> `store.id`), `amount`, `status`, `payoutMethodId` (FK -> `PayoutMethod.id`), `createdAt`
19. **`PayoutMethod`**: `id`, `storeId` (FK -> `store.id`), `type`, `accountName`, `accountReference`, `isActive`, `createdAt`, `updatedAt`
20. **`Rating`**: `id`, `value`, `storeId`, `productId`, `comment`, `userId`, `createdAt`, `updatedAt`
21. **`Report`**: `id`, `comment`, `storeId`, `productId`, `userId`, `createdAt`, `updatedAt`
22. **`Notification`**: `id`, `userId`, `type`, `title`, `message`, `entityType`, `entityId`, `isRead`, `createdAt`

### 2.2 All 7 Enum Boxes in `drawio/e-mall.drawio`
- `VerificationCodes.type`: `EMAIL`, `RESETPASSWORD`
- `Order.status`: `PENDING_PAYMENT`, `PAID`, `CANCELLED`, `REFUNDED`
- `Order.fulfillmentStatus`: `UNASSIGNED`, `IN_PREPARATION`, `READY_FOR_PICKUP`, `OUT_FOR_DELIVERY`, `COMPLETED`
- `Payment.method`: `cash`, `kashir` *(Kashier payment gateway)*
- `PayoutMethod.type`: `BANK`, `VODAFONE`, `ETISALAT`, `ORANGE` *(Egyptian bank & mobile wallet rails)*
- `Notification.type`: `ORDER_CREATED`, `PAYMENT_SUCCESS`, `PAYMENT_FAILED`, `ORDER_ASSIGNED`, `FULFILLMENT_STATUS_CHANGED`, `STORE_NEW_ORDER`, `ORDER_READY`, `ORDER_CANCELLED`
- `Notification.entityType`: `ORDER`, `PAYMENT`, `STORE`

---

## 3. Gap Matrix: Draw.io Design vs Live `src/apis/` vs Missing From Both

### 3.1 Designed in `drawio/e-mall.drawio` — NOT Implemented in `src/`
| Feature / Entity | Draw.io Design Details | Current Status in `src/` |
|---|---|---|
| **`Payment` collection & `kashir` gateway** | Separate collection (`method`: `cash`\|`kashir`, `amount`, `status`, `phoneNumber`, `transactionId`, `orderId`) | Missing. Only embedded `order.payment: { method: "cod"\|"online", status }` with stub intent and unsigned webhook. |
| **`paymentSplits`** | Splits a `Payment` per `storeId` with `amount`, `status`, `payoutMethodId` | Missing. Zero split-payment models or logic. |
| **`PayoutMethod`** | Per-store payout accounts (`BANK`, `VODAFONE`, `ETISALAT`, `ORANGE`) | Missing. |
| **Mall floor (`store.floor`)** | Floor number/label column on `store` | Missing from `src/apis/store/models/store.model.ts` (has `authorizedBrand` and `isActive` instead). |
| **`Rating`** | Reviews/ratings for stores and products | Missing. |
| **`Report`** | User reports on stores/products | Missing. |
| **Guest sessions** | `LoginSession.isGuest`, `LoginSession.sessionToken`, `Cart.sessionId`, `WishList.sessionId` | Missing in runtime (only unused `src/interfaces/session.interface.ts` mentions `isGuest`/`sessionToken`). |
| **Multi-category products (`ProductCategory`)** | Many-to-many join between products and categories | Missing. Live `Product` has a single `categoryId`. |
| **Verification resend count** | `VerificationCodes.resendCount` | Missing on `VerifyTokens`. |
| **Phone verification flow** | `user.isPhoneVerified` | Field exists on `User` (`default: false`), but no endpoints/services exist. |

### 3.2 Missing From **BOTH** `drawio/e-mall.drawio` AND Live `src/` (Needs New Design)
- **Main / Platform Escrow Wallet**: Holding customer payments centrally before distributing to stores.
- **Store Wallets**: Per-store `pendingBalance` / `availableBalance` tracking.
- **Double-Entry Ledger / `WalletTransaction`**: Immutable audit log for credits, debits, holds, releases, refunds, commissions, and withdrawals.
- **Platform Commissions**: Percentage/fixed commission rules and deduction calculations per store/order.
- **Accounting Module & Payout Workflows**: `Role.ACCOUNTING` exists in `user.model.ts` only — zero routes, approval flows, or reconciliation reports.
- **COD Rider Cash Settlement**: Tracking cash collected by `fulfillment` riders and settling it back to the platform/stores.
- **Inventory / Stock Tracking**: No `stock` field on `Product` or `Variant` (`src/apis/products-and-variants/model/products-and-variants.model.ts:17-50`), no reservation/decrement/restore on checkout/cancel/reject.
- **Delivery Fee Calculation**: `order.totals.deliveryFee` exists in the schema but is hardcoded to `0` (`src/apis/order/services/create-order.service.ts:150`).
- **Multi-Mall Structure** (if planned): Neither diagram nor code has `Mall`, `Floor`, or `Wing` collections (only `store.floor` was in the diagram).

### 3.3 Areas Where Live `src/` Evolved Beyond `drawio/e-mall.drawio`
- **Order architecture**: Evolved from normalized `Order` + `OrederItems` into denormalized, multi-store, snapshot-driven `Order` with partial rejection and customer decision (`accept-partial` / `cancel`).
- **Products & Variants**: Embedded dynamic `variants[]` (`sku`, `price`, `salePrice`, `saleStartAt`, `saleEndAt`, `isDefault`, dynamic `attributes: [{ name, value }]`, `tags`, `salesCount`, `isActive`).
- **Cart & Wishlist**: Variant-level references (`productId` + `variantId` + `storeId`).
- **Roles**: Explicit 5-role enum (`admin`, `user`, `owner`, `accounting`, `fulfillment`); `store.vendorId` renamed to `store.ownerId`.
- **Notifications**: Uses `recipientId`, `readAt`, Socket.IO delivery, and lowercase enums (`order_created`, `order_ready`, `order_cancelled`, `missing_items`, `payment_required`, `payment_success`, `payment_failed`, `delivery_assigned`, `out_for_delivery`, `order_delivered`).

---

## 4. What Is Well-Built & Should Be Preserved

- **Multi-store Snapshot Order Model** (`src/apis/order/models/order.model.ts`) with automatic `pre("validate")` recalculation and server-authoritative pricing (`create-order.service.ts`, `create-order.validation.ts`).
- **Single pure status derivation function** (`deriveOrderStatus` / `applyDerivedOrderStatus` in `recompute-order-status.service.ts`) — needs guard/precedence fixes, not a rewrite.
- **Explicit linear delivery state machine & rider ownership check** (`update-order-delivery-status.service.ts:16-22`, `delivery-actions.service.ts:31-48`).
- **Store-scoped data isolation intent** (`toStoreScopedOrder` + `mapStoreOrderResponse` — needs `ObjectId`/`.toObject()` fixes).
- **Batch cart hydration at checkout** (`create-order.service.ts:49-85` uses `Promise.all` + `$in` + `Map`, checks `product.storeId === rawItem.storeId`).
- **Role escalation blocked on registration** (`registerSchema` strips unknown fields, `register.service.ts:43` hardcodes `role: "user"`, `hashPassword` uses `select: false`).
- **Atomic registration transaction** (`register.service.ts:21-68` wraps `User`, `LoginSession`, `Cart`, `WishList` creation in `withTransaction`).
- **Refresh token rotation with reuse detection & legacy hash migration** (`refresh.service.ts:23-51`, `hash-refresh-token.ts`).
- **Multi-device `LoginSession` schema** with `ip`, `userAgent`, `lastUsedAt`, `revokedAt`, TTL index on `expiresAt`.
- **Cookie security flags** (`cookie-options.ts:6-8`: `httpOnly: true`, `sameSite: "strict"`, `secure` in production — just replace static `expires` with `maxAge`).
- **Centralized notification architecture** with ownership-scoped queries, compound indexes (`{ recipientId: 1, createdAt: -1 }`, `{ recipientId: 1, isRead: 1 }`), and fault isolation.
- **Clean modular layout & strict TypeScript**: `npx tsc --noEmit` exits **0** with `strict: true`.
