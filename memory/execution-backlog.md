# E-Mall Master Execution Backlog (Batched)

> **Audit date:** 2026-12-29  
> **TypeScript baseline:** `npx tsc --noEmit` passes with **0 errors** (`strict: true`).  
> **Git baseline:** Only 1 initial commit (`15c1735`); active `src/` tree is uncommitted.  
> **Source audit files:** [01-business-rules-and-gaps.md](01-business-rules-and-gaps.md), [02-security-audit.md](02-security-audit.md), [03-bugs-and-tech-debt.md](03-bugs-and-tech-debt.md), [04-resume-roadmap.md](04-resume-roadmap.md).

## Execution Ground Rules (MANDATORY)
- Execute **one batch at a time** in order (dependencies flow top-down), starting with **Batch 1**.
- **Independent Review Gate (every batch):**
  1. Main agent implements the batch.
  2. Launch an **independent read-only subagent** (`research` type — **no file edits**) to review all changes in that batch, verify every task, and report bugs, regressions, or security flaws.
  3. Main agent fixes every valid finding returned by the reviewer subagent.
  4. Verify with `npx tsc --noEmit` (plus `npm run build` / relevant tests once wired) and inspect `git diff --stat`.
  5. Create a clean `git commit` for the batch (do **not** `git push` unless explicitly requested).
- Mark completed checkboxes `[x]` and update the Batch Overview status below.
- Never paste real secrets, passwords, emails, phone numbers, or tokens into docs or commits.

## Tag Legend
- `[SEC-CRITICAL]` — Critical security vulnerability (exploit/bypass/data leak)
- `[SEC-HIGH]` — High severity security issue
- `[SEC-MED]` — Medium/Low security hardening issue
- `[BUG]` — Functional / logic / data-integrity bug in existing code
- `[PERF]` — Performance bottleneck / unbounded query
- `[INDEX]` — Missing or misconfigured MongoDB index
- `[HYGIENE]` — Dead code, typos, docs drift, DevOps/build/repo cleanup
- `[FEATURE]` — Unimplemented feature or missing business-core module

## Batch Overview

| Batch | Part | Scope | Priority | Status |
|---|---|---|---|---|
| Batch 1 | Part 1 — Existing Code | Repo Hygiene, Build Config, Swagger Scrub & Git Baseline | P0 | `[x] Done` |
| Batch 2 | Part 1 — Existing Code | Core Express 5 Middleware, Error Handling, CORS, Slugs & Response Mappers | P0 | `[x] Done` |
| Batch 3 | Part 1 — Existing Code | Auth, Sessions, Passwords & Account Security | P0 | `[x] Done` |
| Batch 4 | Part 1 — Existing Code | Notifications & Socket.IO Fixes | P0 | `[x] Done` |
| Batch 5 | Part 1 — Existing Code | Store, Products & Categories Fixes | P0 | `[x] Done` |
| Batch 6 | Part 1 — Existing Code | Cart, Wishlist & Address Fixes | P0 | `[x] Done` |
| Batch 7 | Part 1 — Existing Code | Order, Delivery & Payment Hardening | P0 | `[x] Done` |
| Batch 8 | Part 1 — Existing Code | Database Indexes & List Pagination | P1 | `[ ] Pending` |
| Batch 9 | Part 2 — Unimplemented | Inventory / Stock Management & `salesCount` Updates | P1 | `[ ] Pending` |
| Batch 10 | Part 2 — Unimplemented | Mall Identity (`store.floor`) & Delivery Fee Engine | P1 | `[ ] Pending` |
| Batch 11 | Part 2 — Unimplemented | Financial Core: Main/Escrow Wallet, Store Wallets, Ledger & Commissions | P1 | `[ ] Pending` |
| Batch 12 | Part 2 — Unimplemented | Store Payout Methods, Accounting Workflow (`Role.ACCOUNTING`) & COD Settlement | P1 | `[ ] Pending` |
| Batch 13 | Part 2 — Unimplemented | Real Payment Gateway (Kashier / Paymob), `Payment` Collection & Delivery Proof | P1 | `[ ] Pending` |
| Batch 14 | Part 2 — Unimplemented | Automated Integration Test Suite & OpenAPI / Swagger Regeneration | P2 | `[ ] Pending` |
| Batch 15 | Part 2 — Unimplemented | Deferred `drawio/e-mall.drawio` Features & External Notification Channels | P2 | `[ ] Pending` |
| Batch 15B | Part 2 — Unimplemented | Store Owner Order Workspace (Operational Tabs, Counts, Handover & Safe Signals) | P1 | `[ ] Pending` |
| Batch 16 | Part 3 — Speed & Perf | Query Efficiency, Lean Reads, Projections & MongoDB Pool Tuning | P2 | `[ ] Pending` |
| Batch 17 | Part 3 — Speed & Perf | Caching Layer (Redis / TTL), Auth Lookup Cache & HTTP Cache Headers | P2 | `[ ] Pending` |
| Batch 18 | Part 3 — Speed & Perf | Async Job Queue (Emails/Notifications/Wallet Jobs), Template Cache & Socket.IO Scaling | P2 | `[ ] Pending` |
| Batch 19 | Part 3 — Speed & Perf | HTTP Compression, Graceful Shutdown, Observability & Load Benchmarks | P2 | `[ ] Pending` |

---

# PART 1: Real Issues in the Existing Codebase (Batches 1–8)

---

## Batch 1 — Repo Hygiene, Build Config, Swagger Scrub & Git Baseline

### Tasks
- [x] `[SEC-CRITICAL]` Scrub all hardcoded personal PII, credentials, Mongo ObjectIds, reset token, and **19 expired JWT Bearer tokens** (`swagger/output.json:542-1551`) from `swagger/e-mall.openapi.json` and `swagger/output.json` (`:52-53,100-101,294,331-332,394-396,542-1551` — replace with `<redacted>` placeholders), and rotate any affected personal credentials if reused elsewhere (and generate fresh `JWT_SECRET_KEY`/`JWT_REFRESH_SECRET_KEY` locally because exposed HS256 JWTs allow offline secret brute-forcing).
- [x] `[SEC-CRITICAL]` Gate `/api-docs` behind `environment.NODE_ENV !== "production"` (or admin auth) in `swagger/swagger-docs.ts:5-8` and `src/app.ts:44`; stop hardcoding port `4000` in `swagger/swagger-docs.ts:10`.
- [x] `[HYGIENE]` Fix `swagger/convert.js:6-11` so it doesn't blindly delete every nested `headers` key across the JSON tree (or deprecate it in favor of Batch 14 OpenAPI regeneration).
- [x] `[HYGIENE]` Remove dead/clutter files & directories:
  - `un-used-functions/verify-token.controller.ts` & `un-used-functions/verify-token.service.ts`
  - `tsc-output.txt` (0 bytes)
  - `src/apis/category/services/create-category.service.ts` (0 bytes)
  - `src/apis/products-and-variants/services/get-product-by-filters.service.ts` (unused duplicate)
  - `src/utils/replace-variable.ts` (unused, unescaped regex construction)
  - `src/apis/notifications/services/notification.service.ts` (1-line unused re-export)
  - `src/apis/store/services/get-cart-products-count.service.ts` (unused)
  - `src/apis/store/services/get-wishlist-products-count.service.ts` (unused)
  - `src/apis/wish-list/services/get-wish-list-by-id.service.ts` (unused)
- [x] `[HYGIENE]` Consolidate duplicate doc folders: merge `generated docs/api-docs.docx` (Notifications doc) into `generated-docs/` and remove `generated docs/`.
- [x] `[HYGIENE]` Rename `clone.t` to `.env.example` and remove the trailing `;` on `TOKEN_EXPIRES=15m;`.
- [x] `[HYGIENE]` Update `package.json`: add `dev`, `build`, `start`, `typecheck`, and `test` scripts; move `typescript` and `@types/*` from `dependencies` to `devDependencies`.
- [x] `[HYGIENE]` Update `tsconfig.json`: uncomment and configure `rootDir: "./src"` and `outDir: "./dist"`.
- [x] `[BUG]` Fix startup DB connection in `src/db-connect.ts` and `src/app.ts:25,50`: await `connectDB()` before calling `server.listen()`, and exit with non-zero code on DB connection failure.
- [x] `[SEC-CRITICAL]` Remove plaintext OTP/template `console.log` calls in `src/apis/auth/services/email-send-code-verifcation.service.ts:30-31`, and remove leftover debug logs in `src/apis/store/controller/create-store.controller.ts:13` and `src/apis/store/services/get-all-stores.service.ts:43`.
- [x] `[HYGIENE]` Fix filename/type/import typos:
  - Rename `src/apis/store/services/create-sotre.service.ts` -> `create-store.service.ts` (update imports).
  - Rename `src/apis/auth/services/email-send-code-verifcation.service.ts` -> `email-send-code-verification.service.ts` (update imports).
  - Fix `ISore` (`src/apis/store/models/store.model.ts:3`) -> `IStore`.
  - Fix `ICarTItems` (`src/apis/cart/models/cart.model.ts:3`) -> `ICartItem`.
  - Fix `IResponseUser.id` typed as `number` -> `string` in `src/apis/auth/types/register.types.ts:2` and `src/apis/auth/types/login.types.ts:2`.
  - Remove unused `import { create } from "domain"` in `src/apis/store/controller/get-store-by-id.controller.ts:3`.
- [x] `[HYGIENE]` Reconcile local Git branch with `origin/main` (`fe082d3`): switch/align local branch onto `main` based on `origin/main` **without losing any of the 18 modified + 5 new local files** (incl. `/user` module & `email-verification.validation.ts`), restore the lost `package.json` scripts (`build`, `start`, `dev`) from `origin/main`, remove leftover remote build/backup clutter (`swagger/swagger-docs.js`, `un-used-functions/*.js`, `drawio/.$e-mall.drawio.bkp`), and create the clean Batch 1 commit.

### Done / Verify
- [x] `npx tsc --noEmit` exits `0` and `npm run build` outputs compiled JS cleanly to `dist/`.
- [x] Zero matches for redacted personal email/phone/password/token in `swagger/`.
- [x] `git status` is clean on a baseline commit.

---

## Batch 2 — Core Express 5 Middleware, Error Handling, CORS, Slugs & Response Mappers

### Tasks
- [x] `[SEC-HIGH]` Add explicit `CORS_ORIGINS` allowlist in `src/config/environment.ts` and configure CORS on both Express (`src/app.ts`, with `credentials: true` for refresh cookies) and Socket.IO (`src/socket/socket.server.ts:9-12` — replace `origin: true`).
- [x] `[SEC-HIGH]` Configure `app.set("trust proxy", ...)` in `src/app.ts` so `req.ip` resolves accurately behind reverse proxies (needed for rate limiters and `LoginSession.ip`).
- [x] `[HYGIENE]` Add explicit JSON body size limit (`express.json({ limit: "..." })`) and a 404 fallback handler before `globalErrorHandler` in `src/app.ts`.
- [x] `[SEC-HIGH]` Fix `src/middlewares/xss.ts:4-20` (mounted at `src/app.ts:29`):
  - Skip password fields (`password`, `oldPassword`, `newPassword`, `confirmPassword`, `confirmNewPassword`) so valid passwords containing `<` or `>` are not silently mangled.
  - Stop mutating Express 5's `req.query` getter (creates a throwaway object) and app-level `req.params` (always `{}`).
- [x] `[SEC-HIGH]` Remove global `src/middlewares/quick-validate.middleware.ts` from `src/app.ts:31` (breaks Express 5 `req.query`, never sees `req.params`, forces registration password complexity on `/auth/login`, and enforces 64-hex format on any `token` field); verify every route uses route-level Zod middlewares (`validateBody`, `validateParams`, `validateQuery`).
- [x] `[HYGIENE]` Fix copy-pasted JSDoc/comments referencing `req.body` instead of `req.params` in `src/middlewares/validate-params.middleware.ts:7,17`.
- [x] `[BUG]` Fix `src/middlewares/global-error-handling.middleware.ts`:
  - Remove 162 lines of commented-out legacy error handler (`L1-162`).
  - Fix `handleDuplicateFieldsDB` (`L227-230`): inspect `err.keyValue` safely instead of `err.errmsg.match(...)[0]` (crashes with `TypeError` on MongoDB driver v7 / Mongoose v9).
  - Add proper `ZodError` handling (HTTP `400` instead of `500` in prod when controllers call `schema.parse()` directly, e.g., `get-notifications.controller.ts:15`, `list-products.controller.ts:11`, `src/apis/store/products/controllers/*.ts`).
  - Handle `BSONError` / invalid ObjectId cleanly as `400`.
  - Replace raw `process.env.NODE_ENV === "development"` (`L201`) with `environment.NODE_ENV`.
- [x] `[HYGIENE]` Move `toObjectId` from `src/apis/store/products/services/shared/to-object-id.util.ts` to shared `src/utils/to-object-id.util.ts` and update imports across all 7 notification services + store/product modules.
- [x] `[HYGIENE]` Add shared `escapeRegex(input: string)` helper in `src/utils/escape-regex.util.ts` (consumed in Batch 5).
- [x] `[BUG]` Fix `src/utils/response-mappers.ts:3-38,173-260`:
  - Guard `toCategoryRef`, `toStoreRef`, `toUserRef`, `toProductRef` against unpopulated Mongoose `ObjectId`s (currently `typeof objId === "object"` deletes `*Id` and emits `{}`).
  - Call `.toObject()` when passed a non-`.lean()` Mongoose document before spreading `{ ...doc }`.
  - In `mapStoreOrderResponse` (`L234,255`), extract ID safely when `storeId` is populated instead of `String(s.storeId)`.
  - In `mapOrderResponse` (`L173-191`), map nested `stores[].storeId` and `stores[].items[].productId` refs as well.
  - Add `mapUserResponse` / `mapNotificationResponse` helpers for consistent output.
- [x] `[BUG]` Fix `src/utils/create-slug-from-name.ts:7` so Arabic/non-ASCII names don't collapse to `""` (preserve Unicode letters/digits or transliterate safely).

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] Invalid query params / duplicate key / invalid ObjectId return structured `400`/`409` JSON in `NODE_ENV=production` (no `500` crash).
- [x] Passwords containing `<` or `>` are untouched by `xss.ts`.
- [x] `createSlugFromName("ملابس رجالي")` returns a non-empty slug.
- [x] `response-mappers` unit check confirms unpopulated `ObjectId`s remain intact IDs rather than `{}`.

---

## Batch 3 — Auth, Sessions, Passwords & Account Security

### Tasks
- [x] `[SEC-CRITICAL]` Harden JWT/token secrets & claims:
  - Remove identical hardcoded `"secret-key"` fallbacks in `src/config/environment.ts:9-12`; fail fast on startup if `JWT_SECRET_KEY`, `JWT_REFRESH_SECRET_KEY`, or `TOKEN_HASH_SECRET` are missing, too short, or identical.
  - Add `type: "access" | "refresh"` and unique `jti` (e.g., `crypto.randomUUID()`) in `src/utils/generate-token.ts:3-8` (also fixes same-second `E11000` collision on `LoginSession.refreshToken`).
  - Pin `algorithms: ["HS256"]` and verify token `type` in `src/utils/jwt-verification.ts:11`.
  - Remove silent unkeyed SHA-256 fallback in `src/utils/hash-refresh-token.ts:10-20` (keep legacy lookup only if migrating existing DB rows explicitly).
  - Clean unused `REFRESH_TOKEN_EXPIRES` / stale `// 7 days` comment / unnecessary `async` in `src/utils/auth-tokens.ts:12-17`.
- [x] `[SEC-CRITICAL]` Fix cross-user email verification bypass in `src/apis/auth/services/email-verification.service.ts:16-24`: filter token lookup by `{ userId: user._id, type: "verify", ... }` and explicitly assert `String(code.userId) === String(user._id)`.
- [x] `[SEC-CRITICAL]` Harden OTP & verification tokens:
  - Replace `Math.random()` with `crypto.randomInt(100000, 1000000)` in `src/apis/auth/services/token.service.ts:32`.
  - Switch `src/utils/hash-with-crypto.ts:2-8` from unkeyed SHA-256 to HMAC-SHA256 keyed with `environment.TOKEN_HASH_SECRET`.
  - Remove `unique: true` from `VerifyTokens.token` in `src/apis/auth/models/verify-tokens.model.ts:27-45` (prevents cross-user 6-digit `E11000` collisions) and add compound lookup index `{ userId: 1, type: 1, used: 1 }`.
  - Fix `isUsed: false` typo -> `used: false` in `src/apis/auth/services/token.service.ts:43` (and remove unused `verify` import on `L1`).
  - Add max verification-attempt counter/lockout to prevent OTP brute force.
- [x] `[SEC-CRITICAL]` Re-enable and apply `authSensitiveLimiter` across ALL sensitive routes in `src/apis/auth/router/auth.route.ts:26,32,38,40-54` (`/register`, `/login`, `/logout`, `/forgot-password`, `/reset-password/:token`, `/send-code-email-verification`, `/email-verification`) and `src/apis/user/router/user.router.ts:11` (`/user/change-password`).
- [x] `[SEC-CRITICAL]` Enforce account status & token revocation everywhere:
  - Check `currentUser.isActive === true` and `currentUser.deletedAt === null` in `src/middlewares/authentication.ts:24-39`, `src/apis/auth/services/refresh.service.ts:53-57`, and `src/socket/socket.server.ts:15-39` (Socket currently doesn't query `User` at all).
  - Track/verify `passwordChangedAt` (or `tokenVersion`) against `decoded.iat` so stolen access tokens die after password change/reset.
  - Fix `startsWith("Bearer ")` (with trailing space) and catch invalid `decoded.id` (`401` instead of `BSONError` `500`) in `authentication.ts:12,23`.
  - Standardize `src/middlewares/authorized.ts:10,13` to delegate errors via `AppError` (consistent `status: "fail"`).
- [x] `[SEC-HIGH]` Fix refresh token flow in `src/apis/auth/services/refresh.service.ts:22-70`:
  - Call `jwt.verify` with `JWT_REFRESH_SECRET_KEY`, `algorithms: ["HS256"]`, and assert `type === "refresh"`.
  - Explicitly check `session.expiresAt > new Date()` (don't rely solely on MongoDB's ~60s TTL sweep).
  - Wrap old session revocation + new session creation in a MongoDB transaction (avoids accidental reuse-detection lockout if `create` fails).
- [x] `[BUG]` Fix cookie expiry & logout:
  - Replace startup-frozen `expires: new Date(Date.now() + ...)` in `src/options/cookie-options.ts:4-9` with dynamic `maxAge: environment.REFRESH_TOKEN_EXPIRES` (or factory function).
  - Fix `src/apis/auth/controllers/logout.controller.ts:14-21`: return structured `{ status, message }` JSON instead of bare strings, remove `expires` from `res.clearCookie` options (Express 5 deprecation), remove unused imports `CookieOptions`/`environment`.
  - Change `GET /auth/logout` -> `POST /auth/logout` in `src/apis/auth/router/auth.route.ts:38`.
- [x] `[SEC-HIGH]` Fix password reset flow:
  - Wire `src/apis/auth/services/logoutAllDevices.service.ts` into `src/apis/auth/services/reset-password.service.ts:12-35` so stolen refresh tokens are revoked.
  - Consume the reset token atomically (`findOneAndDelete` / `findOneAndUpdate`) before slow `bcrypt.hash` to eliminate TOCTOU token reuse race; remove redundant `markTokenUsed` right before `deleteOne()` (`L30-32`).
  - Invalidate prior unused reset tokens for the same user in `src/apis/auth/services/request-password-reset.service.ts:12`.
  - Fix broken `resetUrl` in `src/apis/auth/services/email-forgot-password.service.ts:7` (currently points to backend `POST` endpoint -> 404 on click; point to `FRONTEND_URL` from `environment.ts` instead of raw `process.env.BASE_URL`).
  - Fix CWD-dependent template paths (`"./src/apis/auth/templates/..."`) in `email-forgot-password.service.ts:7-12` and `email-send-code-verification.service.ts:19-22` using `path.join(__dirname, "../templates/...")`.
  - Resolve deactivated account reactivation mismatch (`login.service.ts:18-22`, `register.service.ts:35-40`, `reset-password.service.ts:28`): either reactivate on verified reset (`isActive: true`) or update error messages to instruct contacting support.
- [x] `[BUG]` Fix `change-password` flow (`src/apis/user/services/change-password.service.ts:29-62`, `src/apis/user/controller/change-password.controller.ts:18-28`):
  - Return the newly created `{ token, refreshToken }` from the service, set the new `refreshToken` cookie in the controller, and return the new access `token` (stops immediate reuse-detection lockout).
  - Throw `AppError` with `400` (not `401`) for validation errors and replace plain `new Error(...)` in controller with `AppError`.
- [x] `[SEC-MED]` Mitigate enumeration & finish auth consistency fixes:
  - Return generic messages (and perform dummy `bcrypt.compare` when user is missing) in `login.service.ts:15-28`, `request-password-reset.service.ts:9-11`, `email-send-code-verification.service.ts:11`, and `email-verification.service.ts:10-14`.
  - Add `.max(128)` cap to password fields in `register.validation.ts:17-22`, `reset-password.validation.ts:4-16`, and `change-password.validation.ts:4-23` (matching `login.validation.ts:12`).
  - Add route-level Zod param validation for `:token` on `POST /auth/reset-password/:token`.
  - Decide & enforce `isEmailVerified` policy (block login vs block checkout — confirm product decision before enforcing hard block on login).
  - Fix swapped HTTP status codes (`register.controller.ts:30` -> `201`, `login.controller.ts:25` -> `200`).
  - Fix `email-verification.controller.ts:11` (`401` -> `400` for missing body fields).
  - Await `sessionDb.endSession()` inside a `finally` block in `register.service.ts:75,85` and remove unused `createdCart`/`createdWishList` vars (`L25-26`).
  - Include `phoneNumber` consistently in `register.controller.ts:34-38` (using `mapUserResponse`).

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] Cross-user OTP verification returns `400`/`401` (fails).
- [x] Two rapid logins in the same second succeed without `E11000`.
- [x] Deactivated user is rejected on REST, `/auth/refresh`, and Socket.IO handshake.
- [x] `change-password` returns a working new access token & cookie; subsequent `/auth/refresh` succeeds.
- [x] `reset-password` revokes all old sessions.
- [x] Rate limiter triggers `429` on repeated `/auth/login` or `/auth/email-verification` attempts.

---

## Batch 4 — Notifications & Socket.IO Fixes

### Tasks
- [x] `[BUG]` Fix store-owner notification recipient in `src/apis/notifications/services/notify-order-event.service.ts:79-88,172-182`: resolve each `Store.ownerId` (`User._id`) instead of passing `recipientId: String(storeId)`.
- [x] `[PERF]` Dispatch multi-store notifications in parallel (`Promise.allSettled`) instead of sequential `await` inside a `for` loop in `notify-order-event.service.ts`.
- [x] `[BUG]` Fix full-store rejection notification gap in `notify-order-event.service.ts:126-130`: `notifyMissingItems` currently returns early when `order.missingItems.length === 0`, silencing full rejections sent with only `rejectionReason`.
- [x] `[BUG]` Fix double-nested `count` in `GET /notifications/unread-count` (`src/apis/notifications/controllers/get-unread-count.controller.ts:14-15` & `get-unread-count.service.ts:12`) -> return `{ status: "success", data: { count: N } }`.
- [x] `[SEC-MED]` Cap max `limit` (e.g., `.max(100)`) in `src/apis/notifications/validations/notification.validation.ts:15-21` and add limit/pagination to `src/apis/notifications/services/get-unread-notifications.service.ts:9-12`.
- [x] `[BUG]` Preserve existing `readAt` if already read in `src/apis/notifications/services/mark-as-read.service.ts:14-18` and return the updated notification in `src/apis/notifications/controllers/mark-notification-read.controller.ts:15`.
- [x] `[HYGIENE]` Clean/align unused notification artifacts: `NotificationEventDefinitions` (`notification.constants.ts:34-94`), unused `STORE_PREPARING`/`STORE_READY`/`STORE_REJECTED`/`STORE_ORDER` (`order-notification.constants.ts:10-12,23`), unused `mongoose`/`AppError` imports (`notify-order-event.service.ts:1,3,10`), and unused `getSocketServerInstance` (`src/socket/socket.server.ts:55`).

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] Creating/cancelling an order persists notification with `recipientId === store.ownerId` and delivers via Socket.IO room for the owner.
- [x] `GET /notifications/unread-count` returns `{ status: "success", data: { count: <number> } }`.
- [x] Store full rejection (without `missingItems`) sends a notification to the customer.

---

## Batch 5 — Store, Products & Categories Fixes

### Tasks

#### Stores (`src/apis/store/`)
- [x] `[BUG]` Fix route shadowing in `src/apis/store/router/store.router.ts:48,61`: move `GET /my-store` ABOVE `GET /:storeId`. Remove unmounted handler imports (`softDeleteStoreHandler`, `getMyStoreHandler` on `L6,13`) or wire them explicitly. Add `validateParams` ObjectId validation across store routes (`L41-151`).
- [x] `[BUG]` Fix `DELETE /store/:storeId/manage/delete` (`src/apis/store/controller/delete-store.controller.ts:50`): read `req.params.storeId` instead of `req.params.id` (currently always `404`). In `delete-store.service.ts:48-68`, block deletion if open orders exist (or define rule), deactivate store + cascade deactivate its products + strip items from carts/wishlists, and align response message with actual soft-delete behavior.
- [x] `[BUG]` Allow `Role.ADMIN` in `src/apis/store/products/services/shared/ensure-store-for-owner.util.ts:9-25` and `src/apis/store/controller/dashboard.controller.ts:14-18` (and read `req.params.storeId` instead of `Store.findOne({ ownerId: user.id })`).
- [x] `[BUG]` Fix store creation in `src/apis/store/services/create-store.service.ts:61-62` (post-Batch-1 rename): only promote `Role.USER` -> `Role.OWNER` (never demote `admin`/`accounting`/`fulfillment`) and `await user.save()`.
- [x] `[SEC-HIGH]` Add strict Zod validation middleware to `PATCH /store/:storeId/manage/settings` (`src/apis/store/router/store.router.ts:69-74`, `src/apis/store/services/update-store.service.ts:30-57`) to block NoSQL operator injection (e.g., `{ "name": { "$ne": "" } }`), validate `logo`, `openingTime`/`closingTime` (`HH:MM` regex), `authorizedBrand`, `categoryId`, and restrict `isActive` toggling strictly to `Role.ADMIN`.
- [x] `[BUG]` Fix `HH:MM` regex and copy-pasted `"Category name is required"` messages in `src/apis/store/validations/create-store.validation.ts:8-9,32-33,44-55`.
- [x] `[BUG]` Fix `GET /store/admin` filter logic in `src/apis/store/services/get-all-stores.service.ts:32-38` (`filterByActive === false` dead code + pass `query` into `Store.find(query)`).
- [x] `[SEC-MED]` Hide inactive stores on `GET /store/:storeId` (`src/apis/store/services/get-store-by-id.service.ts:7-17`) for non-admins and drop unnecessary `.populate("ownerId")` (discarded by `mapStoreResponse`).
- [x] `[HYGIENE]` Remove dead admin branch on public `GET /store/category/:categoryId` (`src/apis/store/controller/get-stores-by-category.controller.ts:22-30`) or add optional auth middleware; remove unused `createSlugFromName` import (`update-store.service.ts:6`).
- [x] `[PERF]`/`[BUG]` Fix `src/apis/store/services/store-stats.service.ts:34-79`: move `$match` BEFORE `$unwind` in `Cart`, `WishList`, and `Order` aggregations; exclude `cancelled`, `rejected`, and unpaid/failed orders from `bestSelling`.
- [x] `[BUG]` Fix `src/apis/store/services/get-my-order.service.ts:22-27` and `get-my-orders.service.ts:19-24`: drop unnecessary `.populate("userId", "name email")`, remove unused `mapOrderResponse` imports, and ensure `item.productId` stays valid (fixed via Batch 2 mapper or explicit snapshot fields).

#### Products (`src/apis/products-and-variants/` & `src/apis/store/products/`)
- [x] `[BUG]` Add missing `images` field to `productSchema` in `src/apis/products-and-variants/model/products-and-variants.model.ts:69-104` (currently silently stripped by Mongoose strict mode).
- [x] `[SEC-MED]` Require parent `Store` to be `isActive: true, deletedAt: null` on `GET /products` and `GET /products/:slug` (`src/apis/products-and-variants/services/product.service.ts:103,367`).
- [x] `[SEC-HIGH]` Escape search strings with `escapeRegex()` and cap length in `product.service.ts:127`, `list-store-products-public.service.ts:21`, and `list-my-store-products.service.ts:27`.
- [x] `[SEC-MED]` Replace unbounded `.passthrough()` in `src/apis/products-and-variants/validations/product.validation.ts:78-91` with bounded attribute key/value limits (prevent oversized aggregation pipelines).
- [x] `[PERF]` Replace catastrophic O(Products × Orders) `$lookup` + double `$unwind` in `GET /products?sort=best-selling` (`product.service.ts:217-241`) with indexed `salesCount` sort.
- [x] `[BUG]` Fix `?isActive=false` boolean coercion in `src/apis/store/products/validations/store-product.validation.ts:111` (replace `z.coerce.boolean()` with explicit `"true"`/`"false"` parser).
- [x] `[BUG]` Fix sale price edge cases in `src/apis/products-and-variants/services/resolve-variant-price.util.ts:15-37`: require valid `saleStartAt`/`saleEndAt` when set, align `>` vs `>=` validation (`store-product.validation.ts:23`, `validate-sale-window.util.ts:16`).
- [x] `[BUG]` Align `minPrice`/`maxPrice` filters and `price-asc`/`price-desc` sorting in `product.service.ts:133-140,245-248` to account for active `salePrice`; decorate variants in `getProductBySlug` (`L391`); accept both `storeId` and `shopId` in `get-product-by-slug.controller.ts:14`.
- [x] `[BUG]` Fix `createStoreProduct` & `updateMyStoreProduct`: honor `body.slug` (`create-store-product.service.ts:28`); fix `defaultVariantId` creation/replacement in `normalize-variants-for-create.util.ts:13-37` and `normalize-variants-for-update.util.ts:29-42`; align SKU uniqueness case-sensitivity (normalize/lowercase or collate index).
- [x] `[BUG]` Convert `src/apis/store/products/services/delete-my-store-product.service.ts:9,19` to soft-delete (`isActive: false`) + clean carts/wishlists (remove unused `decorateProductPricing` import on `L4`).
- [x] `[HYGIENE]` Remove unused duplicate `createVariantSchema`/`updateProductSchema` from `src/apis/products-and-variants/validations/product.validation.ts:61-75`.

#### Categories (`src/apis/category/`)
- [x] `[SEC-MED]` Protect `GET /categories/:id/usage` with `authorized` + `isAuthorized(Role.ADMIN)` in `src/apis/category/router/category.route.ts:30`; add `validateParams` across category routes (`L30-69`).
- [x] `[BUG]` Fix `checkCategoryUsage` in `src/apis/category/services/category.service.ts:180-188` (replace broken `require("../../product/models/product.model")` with proper ES import of `{ Product }` from `../../products-and-variants/model/products-and-variants.model`), stop swallowing errors, and include child category count so `DELETE /categories/:id` (`L217-227`) actually protects in-use categories.
- [x] `[BUG]` Implement `POST /categories/:id/replace` (`category.service.ts:131-168` — currently a no-op stub: migrate stores, products, child categories, and delete old category inside a transaction), or explicitly remove/return `501` until needed.
- [x] `[BUG]` Prevent circular `parentId` (self-parent or descendant cycle) in `updateCategory` (`category.service.ts:111-118`).
- [x] `[SEC-HIGH]` Escape regex in category name duplicate checks (`category.service.ts:53,99` — e.g., `"C++"` currently throws `SyntaxError`/500).

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] `GET /store/my-store` resolves to owner's store (not `400 Invalid storeId`).
- [x] `DELETE /store/:storeId/manage/delete` works and cascades cleanly.
- [x] `Role.ADMIN` can access store management routes and isn't demoted when creating a store.
- [x] `PATCH /store/:storeId/manage/settings` rejects `{ "name": { "$ne": "" } }` and blocks owner from setting `isActive: true`.
- [x] `GET /products?search=C++` does not crash; `Product.images` persists in MongoDB.
- [x] `DELETE /categories/:id` blocks deleting a category used by products, stores, or subcategories.

---

## Batch 6 — Cart, Wishlist & Address Fixes

### Tasks

#### Cart (`src/apis/cart/`)
- [x] `[BUG]` Fix `GET /cart` (`src/apis/cart/services/get-user-cart.service.ts:12-22`): uncomment/restore `.populate("userId", ...)` and `.populate("items.storeId", ...)` (or rely cleanly on Batch 2 mapper) so `user` and `store` are not `{}`.
- [x] `[SEC-MED]` Require parent `Store` to be `isActive: true, deletedAt: null` in `src/apis/cart/services/selectVariant.util.ts:11-14` and `src/apis/cart/services/attach-cart-pricing.util.ts:43-57`.
- [x] `[BUG]` Allow decreasing/removing stale, deactivated, or deleted items in `src/apis/cart/services/decrease-cart-item.service.ts:24` (don't fail with `404 "Variant not found"` when `Product.isActive` is `false`).
- [x] `[PERF]` Remove wasted `attachCartPricing(cart)` calls discarded by controllers in `add-cart-item.service.ts:39,59`, `decrease-cart-item.service.ts:46`, and `remove-cart-item.service.ts:26` (or return the priced cart).
- [x] `[SEC-MED]` Validate ObjectId format for `variantId` and add sensible max `quantity` cap in `src/apis/cart/validations/cart.validation.ts:4-5`; add `validateParams` in `src/apis/cart/router/cart.router.ts:21-25`.
- [x] `[HYGIENE]` Standardize `/item` vs `/items` paths in `src/apis/cart/router/cart.router.ts:20-25` (coordinate with frontend/OpenAPI); remove invalid `ref: "Variant"` on `cart.model.ts:26`.

#### Wishlist (`src/apis/wish-list/`)
- [x] `[SEC-MED]` Validate ObjectId format for `variantId` (`src/apis/wish-list/validation/add-item.ts:4`) and add `validateParams` (`src/apis/wish-list/router/wish-list.router.ts:16`).
- [x] `[HYGIENE]` Deduplicate `src/apis/wish-list/services/findVariant.util.ts` by reusing shared variant lookup helper with Cart (also enforce parent `Store.isActive: true, deletedAt: null`).
- [x] `[BUG]` Handle deleted/inactive items gracefully and include variant pricing/availability flag in `src/apis/wish-list/services/get-wishlist.service.ts:9-22`.
- [x] `[BUG]` Add `{ timestamps: true }` to `wishListItemSchema` (`src/apis/wish-list/models/wish-list.model.ts:12-28`) and remove invalid `ref: "Variant"` on `L21`.

#### Address (`src/apis/address/`)
- [x] `[BUG]` Fix inverted toggle logic in `src/apis/address/services/set-default-address.service.ts:17-19` so `{ isDefault: true }` on an already-default address stays `true` (idempotent).
- [x] `[BUG]` Wrap default-address switching (`updateMany` + `create`/`save`) and `MAX_ADDRESSES_PER_USER` check in a MongoDB transaction in `src/apis/address/services/create-address.service.ts:16-48` and `set-default-address.service.ts:21-29`.
- [x] `[BUG]` Include `city` (and case-insensitive normalization) in address uniqueness index and checks (`src/apis/address/model/address.model.ts:58`, `create-address.service.ts:22-30`, `update-address.service.ts:18-28`).
- [x] `[BUG]` Promote another address to default (if any exist) when deleting the default address in `src/apis/address/services/delete-address.service.ts:4-10`.
- [x] `[SEC-MED]` Add `.max(...)` length caps and phone format validation in `src/apis/address/validations/address.validation.ts:6-31`; add `validateParams` in `src/apis/address/router/address.router.ts:22-30`.

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] `GET /cart` returns proper `user` and `store` data (not `{}`).
- [x] Decreasing an inactive product's cart item succeeds.
- [x] `PATCH /addresses/:id/default` with `{ isDefault: true }` on the current default stays `true`.
- [x] Same street + landmark in two different cities are allowed.

---

## Batch 7 — Order, Delivery & Payment Hardening

### Tasks
- [x] `[BUG]` Harden checkout (`src/apis/order/services/create-order.service.ts`):
  - Wrap `order.save()` and `cart.items = []; cart.save()` (`L156-159`) inside a MongoDB transaction and guard against concurrent duplicate checkout (atomic cart claim/clear).
  - Require `Store.isActive: true` when fetching stores (`L59-61`).
  - Require `Number.isInteger(quantity)` in addition to `Number.isFinite` and `>= 1` (`L73-76`).
- [x] `[BUG]` Enable `optimisticConcurrency: true` on `OrderSchema` (`src/apis/order/models/order.model.ts:357-360`) and use atomic conditional updates (`findOneAndUpdate`) for concurrent-sensitive operations (rider assignment, store section updates, `accept-partial`, `cancel`, webhook).
- [x] `[BUG]` Add lifecycle state guards in `src/apis/order/services/update-order-store-status.service.ts:28-124`:
  - Block store updates on `cancelled`, `delivered`, `out_for_delivery` orders.
  - Guard against `ready -> rejected` after online payment is `paid` or rider is `assigned`/`collecting`.
  - Enforce valid store section transitions.
- [x] `[BUG]` Fix `deriveOrderStatus` in `src/apis/order/services/recompute-order-status.service.ts:7-38`:
  - Guard `delivery.status === "assigned"` and `"collecting"` so late rejection or `payment.failed` cannot regress `orderStatus` backward and vanish from `GET /delivery/orders`.
  - Clarify/fix backwards naming (`pending` vs `waiting_store_acceptance` at `L36-37`).
  - Remove dead export `recomputeOrderStatus` (`L51-58`).
  - Fix `IMissingOrderItem.itemId` mismatch (`order.model.ts:75`, `accept-partial-order.service.ts:17` vs `MissingOrderItemSchema` `L238-254`).
- [x] `[BUG]` Fix full store rejection in `src/apis/order/services/accept-partial-order.service.ts:16-35`:
  - If a store has `status === "rejected"` and no specific `missingItems`, remove **all** of that store's items (drops store section cleanly) instead of resetting it to `pending` with rejected items intact.
  - Call `notifyOrderEvent` when partial acceptance leaves remaining stores ready (`waiting_payment` or `ready_for_delivery`).
- [x] `[BUG]` Fix `src/apis/order/services/cancel-order.service.ts:24-30`:
  - Guard cancelling when `delivery.status === "assigned"` (either block or atomically unassign `riderId` and notify the rider).
  - Do not fake `payment.status = "refunded"` in DB without a real refund flow (mark `refund_pending` until Batch 13 gateway refund executes).
- [x] `[SEC-CRITICAL]` Lock down `POST /payments/webhook` (`src/apis/order/router/payment.router.ts:8`, `payment-webhook.controller.ts:5-22`, `handle-payment-webhook.service.ts:10-36`, `src/app.ts:27`):
  - Preserve raw request body on webhook route for constant-time HMAC signature verification.
  - Require webhook event ID / idempotency tracking and paid amount/currency validation against `order.totals.grandTotal`.
  - Add strict state-machine guards (block `payment.succeeded` on `cancelled`/`refunded` or before `waiting_payment`; block `payment.failed` on `paid`/`delivered`; require `payment.status === "paid"` before `payment.refunded`).
  - **Stop returning raw `order` PII in HTTP 200** — return minimal `{ status: "ok" }`.
- [x] `[SEC-HIGH]` Replace deterministic `clientSecret` (`pi_secret_${order._id}`) in `src/apis/order/services/create-payment-intent.service.ts:37` with `crypto.randomBytes(32).toString("hex")` (until real gateway replaces stub in Batch 13).
- [x] `[SEC-MED]`/`[BUG]` Harden delivery flows:
  - In `src/apis/order/services/delivery-actions.service.ts:7-29` & `assign-delivery.validation.ts:4`: require explicit `riderId` when caller is `ADMIN` and validate target user has `role: Role.FULFILLMENT, isActive: true, deletedAt: null`.
  - Add admin reassign/unassign transition path (`src/apis/order/services/update-order-delivery-status.service.ts:16-22`).
  - Mask customer PII (`name`, `phone`, exact `street`) in `GET /delivery/orders` (`src/apis/order/services/get-delivery-orders.service.ts:14-22`) for unassigned orders until rider is assigned.
  - Mark COD orders `payment.status = "paid"` upon `delivered` (`update-order-delivery-status.service.ts:57-61`).
  - Eliminate redundant double `Order.findById` reads in `collect`/`start`/`deliver` (`delivery-actions.service.ts:67-93`).
- [x] `[SEC-MED]`/`[BUG]` Order hygiene & consistency:
  - Add 24-hex ObjectId validation via `validateParams` / Zod schemas (`get-user-order.service.ts:10`, `create-order.validation.ts:4`, `assign-delivery.validation.ts:4`, `payment-webhook.validation.ts:4`, routers).
  - Return `mapOrderResponse` consistently from all mutation services instead of raw `order.toObject()` exposing `userId`/`__v`.
  - Mount rate limiters on `/orders`, `/delivery`, and `/payments` (`src/app.ts:40-42`).
  - Replace raw float math (`order.model.ts:371-372,395`, `create-order.service.ts:121`) with consistent rounding / integer minor-unit (piasters) helpers.
  - Add lifecycle timestamps (`paidAt`, `assignedAt`, `collectedAt`, `deliveredAt`, `cancelledAt`) and optional `statusHistory[]` on `Order`.

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] Unsigned `POST /payments/webhook` is rejected (`401`/`403`) and returns no order PII.
- [x] Store cannot mutate `delivered`/`cancelled` orders.
- [x] Concurrent checkout / dual rider assign / concurrent store updates do not silently lose updates.
- [x] Full single-store rejection drops cleanly on `accept-partial`.
- [x] Admin `assign` rejects non-`FULFILLMENT` users.

---

## Batch 8 — Database Indexes & List Pagination

### Tasks
- [x] `[INDEX]` `src/apis/store/models/store.model.ts` (currently 0 indexes): add `{ ownerId: 1, deletedAt: 1 }`, `{ categoryId: 1, isActive: 1, deletedAt: 1 }`, `{ isActive: 1, deletedAt: 1, name: 1 }`, `{ deletedAt: 1, name: 1 }`, and partial unique `{ name: 1 }` (`partialFilterExpression: { deletedAt: { $type: "null" } }`, `collation: { locale: "en", strength: 2 }`).
- [x] `[INDEX]` `src/apis/category/models/category.model.ts` (currently 0 indexes): add unique `{ slug: 1 }`, unique case-insensitive `{ name: 1 }`, and `{ parentId: 1 }`.
- [x] `[INDEX]` `src/apis/wish-list/models/wish-list.model.ts` (currently 0 indexes): add unique `{ userId: 1 }` and `{ "items.storeId": 1 }`.
- [x] `[INDEX]` `src/apis/cart/models/cart.model.ts:56`: make `{ userId: 1 }` **`unique: true`** (prevent duplicate carts per user) and add `{ "items.storeId": 1 }`.
- [x] `[INDEX]` `src/apis/products-and-variants/model/products-and-variants.model.ts:109-118`: add `{ storeId: 1, isActive: 1, createdAt: -1 }`, `{ isActive: 1, createdAt: -1 }`, `{ "variants._id": 1, isActive: 1 }`, and text index on `name`/`description` (`default_language: "none"`).
- [x] `[INDEX]` `src/apis/order/models/order.model.ts:398-401`: add `{ orderStatus: 1, "delivery.status": 1, createdAt: -1 }` and `{ "delivery.riderId": 1, orderStatus: 1, createdAt: -1 }`.
- [x] `[INDEX]` `src/apis/auth/models/verify-tokens.model.ts`: add TTL index on `expiresAt` (`expireAfterSeconds: 0`).
- [x] `[PERF]` Add bounded pagination (`page`/`limit`, max `100`) to `GET /orders` (`get-user-orders.service.ts:6-8`), `GET /delivery/orders` (`get-delivery-orders.service.ts:21`), `GET /store`, `GET /store/admin` (`get-all-stores.service.ts:12,38`), `GET /store/category/:categoryId`, `GET /categories` (`category.service.ts:16`), and `GET /store/:storeId/manage/orders` (`get-my-orders.service.ts:19`).

### Done / Verify
- [x] `npx tsc --noEmit` exits `0`.
- [x] All index definitions compile cleanly and match query shapes (`explain()` verified on local DB when running).
- [x] Every list endpoint caps `limit` and returns pagination metadata (`page`, `limit`, `total`, `totalPages`).

---

# PART 2: Unimplemented Features & Business Core (Batches 9–15)

> **Before starting Part 2**, confirm the **Open Product Decisions** in [04-resume-roadmap.md](04-resume-roadmap.md) (single vs multi-mall, commission model, fund release trigger, COD cash policy, partial-refund timing, payment gateway choice, email verification gate, delivery fee formula).

---

## Batch 9 — Inventory / Stock Management & `salesCount` Updates

### Tasks
- [x] `[FEATURE]` Add `stock` (non-negative integer) and `trackInventory` boolean to `variantSchema` in `src/apis/products-and-variants/model/products-and-variants.model.ts:17-50` and store product validations/services (`reservedStock` intentionally omitted to avoid dual-counter sync drift since `createOrder` decrements `stock` atomically inside a transaction; added `inventoryDeducted` snapshot on `OrderStoreItem` instead, plus `optimisticConcurrency: true` on `productSchema`).
- [x] `[FEATURE]` Validate available stock on cart add/update (soft check) and **atomically decrement** via conditional `findOneAndUpdate` (`stock: { $gte: qty }`, `$inc: { ..., __v: 1 }`) inside the `createOrder` MongoDB transaction.
- [x] `[FEATURE]` Restore stock atomically on order cancellation (`cancelOrder`) and on rejected/removed items (`acceptPartialOrder` / full store rejection).
- [x] `[FEATURE]` Increment `Product.salesCount` (`products-and-variants.model.ts:102`) on order completion (and keep it in sync with the indexed `best-selling` sort from Batch 5; added `{ isActive: 1, salesCount: -1, createdAt: -1 }`).

### Done / Verify
- [x] Concurrent orders for the last item in stock result in exactly 1 success and 1 `409 Out of stock`.
- [x] Cancelling or rejecting items accurately restores `variant.stock`.
- [x] `Product.salesCount` increments on completed orders.

---

## Batch 10 — Mall Identity (`store.floor`) & Delivery Fee Engine

### Tasks
- [x] `[FEATURE]` Add `floor` field to `Store` model (`src/apis/store/models/store.model.ts`), validations, mappers, and filters (per `drawio/e-mall.drawio`); add `Mall` collection + `store.mallId` only if multi-mall is confirmed (single-mall confirmed: `store.floor` + `storeFloorSnapshot` + `{ isActive: 1, deletedAt: 1, floor: 1, name: 1 }` index + `"name logo floor"` projections).
- [x] `[FEATURE]` Replace hardcoded `deliveryFee: 0` (`src/apis/order/services/create-order.service.ts:150`, `order.model.ts:297-302`) with a server-side Delivery Fee calculation service (configurable flat fee, city/zone table, and/or multi-store pickup surcharge).
- [x] `[FEATURE]` Expose estimated delivery fee breakdown endpoint (`GET /orders/quote?addressId=...`) so customers see exact `itemsTotal`, `deliveryFee`, and `grandTotal` before placing the order.

### Done / Verify
- [x] Stores support `floor` in create/update/list/filter responses.
- [x] `POST /orders` computes non-zero authoritative `deliveryFee` matching the configured rule and snapshots it on `Order`.

---

## Batch 11 — Financial Core: Main/Escrow Wallet, Store Wallets, Ledger & Commissions

### Tasks
- [x] `[FEATURE]` Design & create **Main / Platform Escrow Wallet** (tracks held online customer funds, platform commission revenue, and delivery fee revenue).
- [x] `[FEATURE]` Design & create **Store Wallets** (1 per `storeId`): tracks `pendingBalance` (held until delivery/return window) and `availableBalance` (eligible for withdrawal), stored in integer minor units (piasters/cents).
- [x] `[FEATURE]` Design & create immutable **Double-Entry Ledger (`WalletTransaction`)**: records `walletId`, `counterpartyWalletId`, `orderId`, `paymentId`, `idempotencyKey` (unique), `type` (`payment_hold`, `store_credit_pending`, `commission_deduct`, `delivery_fee_credit`, `release_to_available`, `refund_debit`, `payout_hold`, `payout_completed`, `cod_liability`, `cod_settlement`), `amount`, `balanceBefore`, `balanceAfter`, `actorId`, `createdAt`.
- [x] `[FEATURE]` Add **Commission Rules**: global default `commissionRate` + optional per-store/per-category override; snapshot `commissionRate`, `commissionAmount`, and `netStoreAmount` on each store slice when payment/settlement executes.
- [x] `[FEATURE]` Create **`paymentSplits`** records (from `drawio/e-mall.drawio`) linking `Payment` -> each `storeId` with gross amount, commission amount, net payout amount, and status.
- [x] `[FEATURE]` Wire atomic wallet/ledger transaction hooks on:
  - Verified online payment succeeded -> credit Main Escrow Wallet + allocate pending split per store (minus commission) + delivery fee to Platform Wallet.
  - Order delivered (or after return window job) -> move store `pendingBalance` -> `availableBalance`.
  - Refund/partial adjustment -> reverse ledger entries atomically (never delete/mutate old entries).

### Done / Verify
- [x] Double-entry invariant holds after every flow: sum of debits === sum of credits.
- [x] Replaying the same payment/delivery event with the same `idempotencyKey` does not double-credit wallets.

---

## Batch 12 — Store Payout Methods, Accounting Workflow (`Role.ACCOUNTING`) & COD Settlement

### Tasks
- [x] `[FEATURE]` Create **`PayoutMethod`** model & CRUD endpoints under `/store/:storeId/manage/payout-methods` (per `drawio/e-mall.drawio`): `type` (`BANK` | `VODAFONE` | `ETISALAT` | `ORANGE`), `accountName`, `accountReference` (validated & masked in list responses), `isActive`, `isDefault`.
- [x] `[FEATURE]` Create **`PayoutRequest`** model & workflow:
  - Store owner requests withdrawal from `availableBalance` (moves amount into `locked`/`payout_hold` via ledger atomically).
  - `Role.ACCOUNTING` (finally wired!) lists pending requests, approves/rejects (with reason, returning funds to `availableBalance` on reject), and marks paid with bank/wallet transfer reference.
- [x] `[FEATURE]` Build **COD Rider Cash Settlement** module for `Role.ACCOUNTING`:
  - Delivering a COD order records cash-in-hand liability on the `fulfillment` rider's cash account (with optional max cash-in-hand cap blocking new COD assignments).
  - Accounting settles collected cash -> clears rider liability -> credits store wallets (minus commission) and platform delivery fee wallet atomically.
- [x] `[FEATURE]` Build **Accounting Dashboard / Reconciliation Reports** (`/accounting/*`, restricted to `Role.ACCOUNTING` & `Role.ADMIN`): platform escrow balance, pending/available store liabilities, commission revenue, unsettled rider COD cash, ledger export.

### Done / Verify
- [x] Store owner cannot withdraw more than `availableBalance` or access another store's payout methods.
- [x] Only `Role.ACCOUNTING` / `Role.ADMIN` can approve payouts and settle rider COD cash.
- [x] Rejected payout restores `availableBalance` cleanly via reversing ledger entry.

---

## Batch 13 — Real Payment Gateway Integration (Kashier / Paymob), `Payment` Collection & Delivery Proof

### Tasks
- [x] `[FEATURE]` Create standalone **`Payment`** collection (per `drawio/e-mall.drawio`): `orderId`, `userId`, `method` (`cod` | `kashier`), `provider` (`cod` | `kashier` | `sandbox`), `providerOrderId`, `transactionId`, `refundTransactionId`, `checkoutUrl`, `phoneNumber?`, `amountMinor` (minor units), `currency`, `status`, `webhookEventIds[]`, `rawResponseMeta`, `refundInProgress`, `refundAttemptedAt`, `timestamps`.
- [x] `[FEATURE]` Integrate Kashier HPP + v3 Refund REST adapter alongside local sandbox adapter (controlled by `PAYMENT_GATEWAY_MODE`):
  - Replaced stub `create-payment-intent.service.ts` with `Payment` record + gateway session creation.
  - Added signed `x-kashier-signature` webhook verification directly from `req.rawBody` (strict signed `data.status`, required `signatureKeys`, prototype-key guard, exact status allowlists), idempotent event processing, exact amount/currency validation, and atomic-leased `POST /payments/:orderId/refund`.
  - Connected webhook success/refund directly to Batch 11 Escrow/Ledger split service.
- [x] `[FEATURE]` Add **Delivery Confirmation Proof** (6-digit OTP sent ONLY to customer notification feed, atomic pre-reserved 5-attempt lockout, customer regeneration endpoint, admin override reason audit, optional `proofPhotoUrl`, and mandatory `codCashReceived: true` checkbox for COD).

### Done / Verify
- [x] Sandbox payment succeeds end-to-end (checkout -> stores ready -> payment session -> signed webhook -> wallet splits created).
- [x] Sandbox refund updates gateway, `Payment`, `Order`, and reversing ledger entries atomically.
- [x] Rider cannot mark an order `delivered` without valid confirmation proof.

---

## Batch 14 — Automated Integration Test Suite & OpenAPI / Swagger Regeneration

### Tasks
- [x] `[FEATURE]` Set up automated test runner (Vitest + Supertest against isolated local replica-set DB `e-mall-test` for transaction testing) and wire `npm test` in `package.json`.
- [x] `[FEATURE]` Write integration tests covering critical flows:
  - Auth (register transaction, login, cross-user OTP rejection, refresh rotation + reuse detection, active-user reset revokes sessions, change-password returns usable tokens, deactivated user rejection & A2).
  - Store/Catalog/Cart (admin access, owner promotion & isolation, `isActive`/`commissionRate` guards, `store.floor`, soft delete cascade, category usage protection, cart pricing with sales & inactive decrease).
  - Multi-store Orders (unverified email A1 gate, quote vs checkout, duplicate checkout race, full single-store rejection, `accept-partial`, cancel stock restoration, dual rider assign, OTP/COD delivery proof).
  - Payments & Wallets (HMAC webhook rejection, replay idempotency, double-entry ledger balance invariant, commission overrides & stripping, refund reversal, payout approve/reject/pay, COD settlement, CSV export).
- [x] `[HYGIENE]` Regenerate clean OpenAPI 3.1 specification (`swagger/e-mall.openapi.json`, 77 paths / 94 operations) covering **all** mounted routers with proper `{param}` templates and `components.schemas` (deleted drifted `swagger/convert.js` and `swagger/output.json`).

### Done / Verify
- [x] `npm test` passes consistently locally (5/5 test files, 15/15 tests green).
- [x] Generated OpenAPI spec matches every live Express route with zero hardcoded IDs, JWTs, or PII.

---

## Batch 15 — Deferred `drawio/e-mall.drawio` Product Features & External Notification Channels

### Tasks
- [x] `[FEATURE]` **`Rating` module**: store and product ratings/reviews (verified buyers only, average rating aggregation on store/product, self-rating blocked, transactional recalculation, public email/orderId stripped).
- [x] `[FEATURE]` **`Report` module**: customer/user moderation reports on stores and products + admin review queue (partial unique open-report index, self-report blocked, closed-report guard).
- [x] `[FEATURE]` **Guest sessions**: `LoginSession.isGuest`/`sessionToken` (partial unique indexes), `Cart.sessionId`, `WishList.sessionId` (`$type: "objectId"` partial unique indexes), `authOrGuest`, and transactional merge-cart/wishlist-on-login/register + `POST /auth/guest/merge`.
- [x] `[FEATURE]` **Phone verification**: OTP flow (`POST /auth/send-phone-verification`, `PATCH /auth/phone-verification`) to verify `user.isPhoneVerified` with SMS/WhatsApp provider adapter (`sandbox`/`webhook`).
- [x] `[FEATURE]` **Multi-category products (`categoryIds[]`)**: products support primary `categoryId` + up to 5 synced `categoryIds[]` (backwards-compatible), combined `category` + `search` `$and` filtering, `checkCategoryUsage`, and transactional `replaceCategory`.
- [x] `[FEATURE]` **`VerifyTokens.resendCount`**: track resend count & 60s cooldown on verification/reset/phone OTPs (partial unique active index + preserved across lockouts).
- [x] `[FEATURE]` **External notification channels**: async Web Push (`PushSubscription` CRUD + SSRF checks + shared-device deactivation + per-subscription retry) and Email delivery plugged into `src/apis/notifications/` with `externalMessage`/`skipExternalChannels` to prevent delivery OTP leakage.

### Done / Verify
- [x] Each deferred feature ships with Zod validation, ownership checks, indexes, tests (`tests/batch15-features.test.ts` — 7/7, full suite 6/6 files / 22/22 tests green), and OpenAPI updates (92 paths / 111 operations).

---

## Batch 15B — Store Owner Order Workspace (Operational Tabs, Counts, Handover & Safe Signals)

> **Design Note (from critical review on 2026-12-29):**  
> The user requested store-side order management buckets (*initially phrased as "غير منفذ وجاري وغير منفذ" — corrected to distinct operational states*) so store owners feel like they have an independent workspace.  
> **Critique accepted into spec:**
> - **Do NOT lump `pending` + `rejected` + `cancelled` into one "unfulfilled" bucket** — store owners would risk preparing cancelled orders.
> - **Do NOT over-isolate the store from reality**: hiding `orderStatus === "cancelled"` and rider pickup state breaks operations. Keep isolating Store B's items, customer PII, and global payment totals, **but** expose safe store-relevant lifecycle signals (`isCancelled`, `isWaitingCustomerDecision`, `pickupState`).
> - **Store completion != customer delivery**: a store's operational responsibility ends when the mall rider collects/picks up the store's bag (with a clear distinction between `ready` on counter vs `picked_up` vs `delivered`).

### Tasks
- [x] `[FEATURE]` Add store-scoped operational status filtering on `GET /store/:storeId/manage/orders?view=...` (with pagination from Batch 8) covering **distinct operational views** (never collapsing `pending`, `rejected`, and `cancelled` together):
  - `new` (`store.status === "pending"` and global order not cancelled) — requires immediate action.
  - `in_progress` (`store.status === "preparing"` and global order not cancelled) — actively being prepared.
  - `ready_for_pickup` (`store.status === "ready"` and rider has not collected this store yet, order not cancelled) — waiting on counter for pickup.
  - `completed` (store bag handed over / collected by rider, or global order `delivered`) — operationally finished for the store (ties into Batch 11/12 wallet ledger).
  - `waiting_customer` (`store.status === "rejected"` / missing items reported, order not cancelled) — paused waiting for customer decision.
  - `cancelled` (global `orderStatus === "cancelled"`) — dead order, clear alert: **do NOT prepare**! *(UI may group `waiting_customer` + `cancelled` under an `issues` filter if desired, while keeping their statuses distinct in API & payload.)*
- [x] `[FEATURE]` Add `GET /store/:storeId/manage/orders/counts` returning live badge counts per view using a single `$facet` aggregation scoped to `stores.storeId`.
- [x] `[FEATURE]` Add explicit per-store handover tracking on `Order.stores[]` (`handedOverAt`, `handedOverByRiderId`, `storeFulfillmentStatus: "waiting_rider" | "picked_up" | "delivered"`) updated via `PATCH /delivery/orders/:orderId/stores/:storeId/pickup` and synced on `start`/`deliver` — so `ready` and `completed` are never conflated.
- [x] `[FEATURE]` Update `mapStoreOrderResponse` (`src/utils/response-mappers.ts`) to keep stripping Store B items, customer PII, global totals, and rider IDs **while exposing safe store-level operational flags**: `storeViewStatus`, `isCancelled`, `isWaitingCustomer`, sanitized `cancellationReason?`, `pickupState`, and `handedOverAt`.
- [x] `[FEATURE]` Enforce server-side rule blocking a store from updating `pending`/`preparing`/`ready` once global order is `cancelled` or after handover (`picked_up`), plus blocking customer cancel and admin reassign/unassign after bag pickup.
- [x] `[HYGIENE]` **Architecture decision**: Kept embedded `stores[]` inside `Order` (did **not** split into a separate `StoreOrder` collection).

### Done / Verify
- [x] Store owner sees separate tabs & badge counts for `new`, `in_progress`, `ready_for_pickup`, `completed`, and `issues`/`cancelled`.
- [x] A cancelled order NEVER appears in `new`/`in_progress` and immediately alerts the store owner to stop preparing (with sanitized `cancellationReason`).
- [x] A `ready` order waiting for a rider is clearly separated from an order already picked up/delivered.
- [x] Store A still cannot see Store B's items, buyer PII, payment method/status, rider IDs, or global totals (`tests/batch15b-store-workspace.test.ts` green).

---

# PART 3: Speed & Performance Optimization (Batches 16–19)

> **Note:** Urgent P0/P1 performance fixes in existing code are already handled earlier in **Part 1** — specifically: `GET /products?sort=best-selling` O(Products × Orders) `$lookup` (**Batch 5**), `$unwind`-before-`$match` in `store-stats.service.ts` (**Batch 5**), wasted `attachCartPricing` calls in cart mutations (**Batch 6**), double `Order.findById` in delivery actions (**Batch 7**), and core MongoDB indexes + list pagination (**Batch 8**). **Part 3** builds production-grade speed, caching, async processing, and scalability on top.

---

## Batch 16 — Query Efficiency, Lean Reads, Projections & MongoDB Pool Tuning

### Tasks
- [x] `[PERF]` Convert read-only Mongoose queries across `store`, `products-and-variants`, `category`, `cart`, `wish-list`, `address`, `order`, and `notifications` to `.lean()` with explicit `.select(...)` projections (`ensureStoreForOwnerLean`, single-lean `getMyStore`, store-order field projection stripping buyer/payment/totals at the DB layer) to skip document hydration overhead and reduce payload size.
- [x] `[PERF]` Parallelize remaining sequential independent DB queries (`get-stores-by-category.service.ts` runs `Category.findById` + `Store.find` + `countDocuments` via `Promise.all`; pagination queries run in parallel).
- [x] `[PERF]` Introduce cursor-based (keyset) pagination option (`createdAt` + `_id`, `src/utils/cursor-pagination.util.ts`) on high-volume feeds (`GET /orders`, `GET /notifications`, `GET /notifications/unread`, `GET /products`) with matching compound `_id: -1` indexes and strict cursor validation.
- [x] `[PERF]` Tune MongoDB connection options in `src/db-connect.ts`: configurable `maxPoolSize`, `minPoolSize`, `serverSelectionTimeoutMS`, `socketTimeoutMS`, and `autoIndex: NODE_ENV !== "production"` with explicit `npm run db:sync-indexes` (`src/scripts/sync-indexes.ts`).
- [x] `[PERF]` Run `explain("executionStats")` audit (`npm run db:audit-plans`, `src/scripts/audit-query-plans.ts`) across hot queries (`GET /products`, `GET /store/:storeId/products`, `GET /cart`, `GET /delivery/orders`, `GET /store/:storeId/manage/dashboard`, `GET /notifications`, `GET /notifications/unread`) — fixed `Cart`/`WishList` partial unique index lookup (`buildOwnerQuery` with `$eq` + `$type: "objectId"`) and verified **10/10 `IXSCAN` (zero `COLLSCAN`)**.

### Done / Verify
- [x] `npx tsc --noEmit` exits `0` (`npm run build` green, `npm test` 8/8 files / 25/25 tests green).
- [x] `explain("executionStats")` confirms `IXSCAN` and low `totalDocsExamined / nReturned` ratio on all hot queries.

---

## Batch 17 — Caching Layer (Redis / TTL), Auth Lookup Cache & HTTP Cache Headers

### Tasks
- [x] `[PERF]` Introduce a `CacheService` (`src/services/cache.service.ts`, Redis via `ioredis` with automatic bounded in-memory TTL+LRU fallback + separate `authMemoryStore` + reconnect resync) with O(1) namespace versioning and invalidation helpers (`src/services/cache-invalidation.util.ts`).
- [x] `[PERF]` Cache read-heavy, low-write mall data:
  - `GET /categories` and `GET /categories/:id` (TTL 300s, invalidated on admin category create/update/delete/replace).
  - `GET /store`, `GET /store/category/:categoryId`, and `GET /store/:storeId` (TTL 120s, invalidated on store create/update/status toggle/delete/rating).
  - Hot `GET /products` / `GET /products/:slug` / store public products and `GET /store/:storeId/manage/dashboard` stats (TTL 60s) with mutation invalidation across products, ratings, cart, wishlist, orders, accept-partial, guest merge, and payment webhooks (skipping cache on cursor/catchall/empty product lists).
- [x] `[PERF]` Cache authenticated user status lookup in `src/middlewares/authentication.ts` (TTL `AUTH_CACHE_TTL_SECONDS=45s`, lowercased key, dedicated memory bucket) with instant cache eviction on password change/reset, role change, deactivation, soft-delete, refresh reuse, or logout-all (explicit post-commit invalidation + `User` Mongoose hooks).
- [x] `[PERF]` Add HTTP caching headers (`ETag`, `Cache-Control: public, max-age=..., stale-while-revalidate=...`, `Vary: Accept-Encoding`, including `304` freshness and `no-store` guards on errors/`Set-Cookie`/`Authorization`) via `src/middlewares/http-cache.middleware.ts` on public catalog, store, category, and rating `GET` routes.

### Done / Verify
- [x] Cache hit/miss metrics verify >80% hit rate on repeated catalog/category reads and instant invalidation on admin/owner updates (`tests/batch17-caching.test.ts` green).
- [x] Deactivated users and changed passwords are immediately rejected after cache eviction.

---

## Batch 18 — Async Job Queue, Non-Blocking I/O & Socket.IO Scaling

### Tasks
- [x] `[PERF]` Introduce a background job queue (`src/services/job-queue.service.ts`: BullMQ + Redis when `REDIS_URL` is configured, non-blocking in-process async fallback with retry/backoff & redacted DLQ) to move slow I/O off the HTTP request path:
  - Offload SMTP emails (`src/apis/auth/services/email.service.ts`) via `enqueueEmail` for registration verification and forgot-password; enabled Nodemailer connection pooling (`pool: true`, `maxConnections: 5`, `maxMessages: 100`) + explicit SMTP timeouts; sensitive `email.send` jobs use `removeOnComplete: true, removeOnFail: true` in BullMQ.
  - Offload non-critical notification side-effects (`order.notify`, `notification.create`) from `create-order.service.ts`, `cancel-order.service.ts`, `update-order-store-status.service.ts`, and `accept-partial-order.service.ts`.
  - Background maintenance workers (`src/services/background-jobs.service.ts`): `expireAbandonedOnlineOrders` (`pending`/`failed`), `releaseEligiblePendingSplits` (non-starving `$lookup` sweep + `{ status: 1, orderId: 1 }` index), and `runLedgerReconciliationCheck` (`.unref()` schedulers started only in `startServer()`).
- [x] `[PERF]` Cache email HTML templates in memory after first load (`src/apis/auth/services/email-template.service.ts`, deduplicating concurrent initial reads with `path.basename` guard) instead of reading from disk on every email send.
- [x] `[PERF]` Prepare `src/socket/socket.server.ts` for horizontal scaling: optional `@socket.io/redis-adapter`, tuned `pingInterval`/`pingTimeout`/`maxHttpBufferSize`/`perMessageDeflate: false`, auth cache reuse, room normalization, and clean `closeSocketServer()`.

### Done / Verify
- [x] Auth & order HTTP endpoints no longer block on SMTP latency (`tests/auth.test.ts` awaits `jobQueue.waitForIdle()`, zero flake).
- [x] Email templates are read from disk once per process (`tests/batch18-async-queue.test.ts` green).
- [x] Socket.IO Redis adapter & tuning configured cleanly with safe teardown (`tests/batch18-async-queue.test.ts` green).

---

## Batch 19 — HTTP Compression, Graceful Shutdown, Observability & Load Benchmarks

### Tasks
- [x] `[PERF]` Add HTTP response compression (`compression` middleware with >1KB threshold and `x-no-compression` bypass) for JSON API responses in `src/app.ts`.
- [x] `[PERF]` Configure Node HTTP server tuning (`server.keepAliveTimeout = 65_000`, `server.headersTimeout = 66_000`) and idempotent graceful shutdown (`SIGTERM`/`SIGINT` via `process.on`, `closeIdleConnections()` + closing Socket.IO before awaiting HTTP drain + fallback `closeAllConnections()`, then job queue, email transporter, cache, and MongoDB).
- [x] `[PERF]` Add low-overhead structured logging (`pino` + `pino-http` in `src/utils/logger.ts` with header/query redaction and `/auth/reset-password/:token` path redaction), per-client MongoDB slow-query monitor (`src/utils/slow-query-logger.ts`, default `100ms`), and `/health` + `/ready` probes (`src/apis/health/router/health.router.ts`, `no-store`, bounded 2s ping timeout, `503` on shutdown).
- [x] `[PERF]` Add repeatable `autocannon` load-testing script (`npm run perf:bench` -> `src/scripts/load-benchmark.ts`) covering `GET /products`, `GET /cart`, `POST /orders`, and `PATCH /store/:storeId/manage/orders/:orderId` against isolated loopback `e-mall-test` DB with true nearest-rank `p95`, `errors`/`timeouts` assertions, and cache hit-rate reporting.

### Benchmark Baseline (Post-Part 3, isolated local MongoDB 8.0 `rs0` `e-mall-test`, `2026-12-29`)
> **Honest note:** No pre-Part 3 `autocannon` run was captured before Batch 16, so the table below is the recorded **post-Part 3 baseline** for future regressions/comparisons.

| Endpoint | Requests | `2xx` | `non2xx` / `5xx` / Errors / Timeouts | Avg RPS | `p50` (ms) | `p95` (ms) | `p99` (ms) |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| `GET /products` (`c=10, 3s`) | 8,170 | 8,170 | 0 / 0 / 0 / 0 | 2,724.34 | 3 | 5.99 | 9 |
| `GET /cart` (`c=10, 3s`) | 1,012 | 1,012 | 0 / 0 / 0 / 0 | 337.34 | 27 | 39.72 | 62 |
| `POST /orders` (`c=1, n=30`) | 30 | 30 | 0 / 0 / 0 / 0 | 30 | 15 | 24.59 | 54 |
| `PATCH /store/:id/manage/orders/:id` (`c=1, n=30`) | 30 | 30 | 0 / 0 / 0 / 0 | 30 | 7 | 10.34 | 13 |

Cache metrics during benchmark: `backend=memory`, `hits=9231`, `misses=33`, `hitRate=99.6%`.

### Done / Verify
- [x] Load test runs cleanly with documented `p50`/`p95`/`p99` latency, `0` `non2xx`, `0` `5xx`, `0` errors, and `0` timeouts.
- [x] Slow-query logger flags synthetic slow queries and ignores heartbeat commands (`ping`).
- [x] Graceful shutdown drains HTTP keep-alive sockets, live WebSocket connections, Socket.IO, queue, cache, and MongoDB cleanly in `<5s` with exit code `0` (`tests/batch19-observability.test.ts` 6/6, full suite **11/11 files / 38/38 tests**, OpenAPI **96 paths / 115 operations**).

---

# PART 4: Adversarial Audit Remediation & Hardening (Batches 20–23)

> All items below were verified directly against `src/` during the full adversarial white-box audit (`2026-12-30`). Zero nitpicks or unreachable theoretical warnings are included; unreachable `npm audit` advisories (`mongoose` `sanitizeFilter`/`__proto__`, `mongodb` CSOT, `ip-address`, unused `nodemailer` surfaces) were triaged out.

---

## Batch 20 — Multi-Tenant Catalog Security, Injection, SSRF & Cart/Wishlist Atomicity

### Tasks
- [x] `[HIGH]` Fix cross-tenant variant `_id` hijacking in `normalize-variants-for-update.util.ts` (reject any `variant._id` not belonging to `existingById` and reject duplicate `_id`s), add unique index on `variants._id` in `products-and-variants.model.ts`, and include `productId` awareness in `find-active-variant.util.ts` / `merge-guest-data.service.ts`.
- [x] `[MEDIUM]` Fix MongoDB aggregation expression injection in `GET /products` (`product.service.ts` wrap `attribute.name` / `attribute.values` in `{ $literal: ... }`; `product.validation.ts` restrict catchall keys to `/^[a-zA-Z0-9_-]{1,50}$/`).
- [x] `[MEDIUM]` Harden SSRF validation on push subscriptions (`notification.validation.ts`: strip trailing dots, block full IPv6 private/NAT64/6to4/Teredo/IPv4-compatible/hex-mapped ranges; `external-notification.service.ts`: DNS lookup check before webhook dispatch) and add `redirect: "error"` to `sms.service.ts`.
- [x] `[LOW]` Block Web Push dispatch to deactivated/soft-deleted users in `external-notification.service.ts` (`runExternalDispatch`).
- [x] `[LOW]` Replace read-modify-save with atomic MongoDB updates (`$pull` / conditional `$inc`) in `decrease-cart-item.service.ts`, `remove-cart-item.service.ts`, and `remove-wishlist-item.service.ts`.
- [x] `[TEST]` Add `tests/batch20-catalog-security.test.ts` covering all 5 fixes.

### Done / Verify
- [x] Independent read-only review subagent findings fixed (populated ID check in cart/wishlist pricing, transient DNS error handling, full IPv6 8-hextet expansion & zone rejection, partial unique index, stale doc return & decrease retry loop, uppercase variant `_id` check).
- [x] `npx tsc --noEmit`, `npm run build`, and relevant tests pass with `0` errors (`5/5` test files, `13/13` tests).
- [x] Clean `git commit` created.

---

## Batch 21 — Payment Webhooks, Late Capture Recovery, Unpaid Timeout, Refund Idempotency & COD Cap Concurrency

### Tasks
- [x] `[HIGH]` Bind Kashier webhook parsing strictly to HMAC-signed `signatureKeys` (`payment-gateway.service.ts`, `payment-webhook.controller.ts`): reject unsigned `merchantOrderId`, `orderId`, or `transactionId` fields and extract only signed values (ignoring `null` optional fields).
- [x] `[HIGH]` Recover late `payment.succeeded` webhooks for cancelled/already-paid orders (`handle-payment-webhook.service.ts`, `order-settlement.service.ts`): persist `transactionId` and `eventId`, mark payment `refund_pending`, record `external_clearing -> escrow` ledger hold, isolate secondary payments from primary `paymentRecordId`/`PaymentSplit`s, and reverse cleanly on refund.
- [x] `[HIGH]` Add `waitingPaymentAt` on `Order` (`order.model.ts`, `recompute-order-status.service.ts`) and measure `expireAbandonedOnlineOrders` timeout from `waitingPaymentAt` instead of `createdAt` (`background-jobs.service.ts`).
- [x] `[HIGH]` Fix COD cash-in-hand cap bypass (`cod-settlement.service.ts`, `update-order-delivery-status.service.ts`, `delivery-actions.service.ts`): include candidate order `grandTotal` and serialize concurrent COD assignments inside a MongoDB transaction locking the pre-created rider `RIDER_COD_<riderId>` wallet.
- [x] `[MEDIUM]` Verify `String(paymentDoc.orderId) === String(order._id)` on payment webhooks (`handle-payment-webhook.service.ts`) to prevent cross-order `orderId`/`providerOrderId` confusion (and stop binding unknown `providerOrderId` to primary payment record).
- [x] `[MEDIUM]` Make gateway refunds idempotent across retries (`payment.model.ts`, `payment-gateway.service.ts`, `refund-order-payment.service.ts`): persist `refundIdempotencyKey` and durably save `refundTransactionId` with fenced lease immediately after Phase 2; skip Phase 2 if already recorded.
- [x] `[LOW]` Guard zero-total COD order delivery (`update-order-delivery-status.service.ts`): skip `Payment.create` when `grandTotal === 0` and mark `codSettlementStatus = "settled"`.
- [x] `[TEST]` Add `tests/batch21-financial-hardening.test.ts` covering all 7 fixes.

### Done / Verify
- [x] Independent read-only review subagent findings fixed (secondary payment isolation & refund path, fenced lease release & non-silent `refundTransactionId` persistence, pre-created rider COD wallet avoiding `E11000`, in-tx re-read of `grandTotal`, same-rider reassign cap fix, `null` optional webhook fields, clearing `waitingPaymentAt`).
- [x] `npx tsc --noEmit`, `npm run build`, and relevant tests pass with `0` errors (`5/5` test files, `18/18` tests).
- [x] Clean `git commit` created.

---

## Batch 22 — Auth, Socket.IO Revocation, Cache/Redis Consistency, CORS & Queue/Shutdown Reliability

### Tasks
- [x] `[HIGH]` Disconnect revoked/expired Socket.IO sessions (`socket.server.ts`): export `disconnectUserSockets(userId)`, enforce `decoded.exp` auto-disconnect timer (plus post-join re-check), and invoke on `logoutAllDevices`, `change-password`, `reset-password`, refresh reuse detection, and user deactivation/soft-delete (plus deactivate `PushSubscription` on deactivation/deletion).
- [x] `[HIGH]` Fix `cacheService.invalidateNamespace()` first-call no-op in Redis (`cache.service.ts`): default missing namespace versions to `0` (`v0 -> v1`) in both Redis and memory, and keep `del()` exact across versioned keys.
- [x] `[MEDIUM]` Prevent Redis reconnect race (`cache.service.ts`): keep `redisReady = false` until `clearRedisKeys(client)` completes and match version source/store via a single `ensureRedis()` call.
- [x] `[MEDIUM]` Add `"x-guest-session"` to `corsOptions.allowedHeaders` (`src/config/cors-options.ts`).
- [x] `[MEDIUM]` Reset `rotatedTokens = null` and recompute `txNow` (tracked via `lastTxNow`) at the top of `withTransaction` in `refresh.service.ts`.
- [x] `[MEDIUM]` Drain pending external notifications (`waitForPendingExternalNotifications()`) in `gracefulShutdown()` (`src/app.ts`) before closing SMTP/cache/MongoDB.
- [x] `[MEDIUM]` Harden `JobQueueService` (`job-queue.service.ts`): reset `bullInitPromise` on failure with retry cooldown, add `closing` guard, avoid permanently disabling `bullReady` on non-disconnect errors, and replace silent production Redis error suppression with throttled warnings across queue/cache/socket.
- [x] `[LOW]` Guard non-string `j:` JSON cookies in `POST /auth/logout` (`logout.controller.ts`, `logout.service.ts`).
- [x] `[TEST]` Add `tests/batch22-auth-socket-cache-resilience.test.ts` covering these fixes.

### Done / Verify
- [x] Independent read-only review subagent findings fixed (reconnect resync return status & single `ensureRedis()`, exact `del()` version matching, user hook operators/hard-delete/reactivation/session checks, `lastTxNow`, post-join socket re-check & finite/long `tokenExp` timer, `jobQueue.closing` guard & worker-before-idle close order).
- [x] `npx tsc --noEmit`, `npm run build`, and relevant tests pass with `0` errors (`6/6` test files, `27/27` tests).
- [x] Clean `git commit` created.

---

## Batch 23 — Dependency Security Upgrades, Validation Bounds, `/ready` Hardening & Full Verification

### Tasks
- [x] `[HIGH]` Upgrade production dependencies to fix reachable Pre-Auth DoS & CVE advisories (`body-parser 2.4.0`, `socket.io` stack: `engine.io 6.6.13`, `ws 8.23.4`, `socket.io-parser 4.2.8`, `zod 4.6.7`, `mongoose 9.14.1`, `mongodb 7.10.1`, `proxy-addr 2.0.8`) and remove dead `uuid` / `@types/uuid` from `package.json`. (Only `nodemailer 8.0.11` remains — breaking major `11.4.1`, unreachable through HTTP API.)
- [x] `[MEDIUM]` Cap formatted Zod issues to first 10 with per-issue (200 chars) and total (1000 chars) truncation (`validate-body.middleware.ts`, `validate-params.middleware.ts`, `global-error-handling.middleware.ts`) and add `.max()` bounds to `variants` (50), `images` (20), `tags` (30), `attributes` (30) (`store-product.validation.ts`) and `missingItems` (100) (`store-order.validation.ts`).
- [x] `[LOW]` Add `.max(254)` to all 6 `.email()` schemas (`register`, `login`, `forgot-password`, `email-verification` x2, `create-store`).
- [x] `[LOW]` Harden `GET /ready` (`health.router.ts`, `src/app.ts`): probe-safe `60 req / 60s` rate limit, 2s ping coalescing cache (bypassed in `test`/shutdown, guarded against reconnect race), and minimal payload in `production`.
- [x] `[TEST]` Add `tests/batch23-hardening-deps.test.ts`, regenerate OpenAPI (`swagger/e-mall.openapi.json` — 96 paths / 115 operations), fix `express-rate-limit` named import warning, and run full `npm test` + `npm audit --omit=dev`.

### Done / Verify
- [x] Independent read-only review subagent findings fixed (probe-safe `/ready` limiter window, per-issue/total message truncation + `validate-params`, `/ready` reconnect cache guard, test route URL fix).
- [x] `npx tsc --noEmit`, `npm run build`, and entire `npm test` suite pass with `0` errors (**22/22 test files, 79/79 tests**).
- [x] Clean `git commit` created.

---

## Batch 24 — Full-Surface Rate Limiting, NoSQL Operator Guard, Image URL/Size & Stored-XSS Hardening, Zero-CVE `nodemailer`

### Tasks
- [x] `[SECURITY]` Add rate limiting (`limiterMax`) to every remaining router in `API_ROUTERS` (`src/app.ts`: `/health`, `/categories`, `/store`, `/cart`, `/wishlist`, `/products`, `/addresses`, `/notifications`).
- [x] `[SECURITY]` Add global NoSQL operator & prototype-pollution key guard (`src/middlewares/nosql-sanitize.middleware.ts`, mounted in `src/app.ts`), Express 5 safe (`req.query` read-only + bracketed flat-key check + `POST /payments/webhook` body bypass before HMAC).
- [x] `[SECURITY]` Add strict HTTP(S) URL validator & length bounds (`src/utils/url-validation.util.ts`, rejecting embedded `user:pass@` credentials) across product/variant `imageUrl`/`images`, store `logo`, and delivery `proofPhotoUrl` (blocking `javascript:`, `data:`, `vbscript:`, `file:`, and oversized inline base64 data URIs).
- [x] `[SECURITY]` Upgrade `nodemailer` to `11.4.1` (`npm audit` -> **0 vulnerabilities** across prod & dev), update `type Transporter`, and add defensive recipient length/whitespace check in `email.service.ts`.
- [x] `[TEST]` Add `tests/batch24-security-hardening.test.ts` and regenerate `swagger/e-mall.openapi.json`.

### Done / Verify
- [x] Independent read-only review subagent findings fixed (embedded credential rejection in `safeHttpUrlSchema`, bracketed Express 5 `simple` query key check, `POST /payments/webhook` body bypass before HMAC, `to.trim().length === 0` guard, accurate test assertions).
- [x] `npx tsc --noEmit`, `npm run build`, `npm audit` (**0 vulnerabilities**), and full `npm test` suite pass with `0` errors (**23/23 test files, 84/84 tests**).
- [x] Clean `git commit` created.
