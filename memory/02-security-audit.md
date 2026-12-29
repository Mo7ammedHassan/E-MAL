# E-Mall Security Audit

> Last audited: **2026-12-29**  
> All findings below are verified against the live codebase with exact relative paths and line numbers. Credential values found in `swagger/` are intentionally redacted here.

---

## Critical Severity

### 1. Unauthenticated Payment Webhook + No Signature/Amount/Idempotency Checks + Unauthenticated PII Leak
- **Locations**: `src/apis/order/router/payment.router.ts:8`, `src/apis/order/controllers/payment-webhook.controller.ts:5-22`, `src/apis/order/services/handle-payment-webhook.service.ts:10-36`, `src/apis/order/validations/payment-webhook.validation.ts:3-12`, `src/app.ts:27`
- **Issue**:
  - `POST /payments/webhook` has zero authentication, zero HMAC signature verification (`src/app.ts:27` parses JSON globally without preserving raw bytes for signature checking), no webhook event ID/replay protection, and no paid-amount/currency check against `order.totals.grandTotal`.
  - Any unauthenticated caller knowing/guessing an `orderId` can mark any online order `"paid"` (free goods), mark paid orders `"failed"` (sabotage/DoS), or mark cancelled orders `"refunded"`.
  - `payment-webhook.controller.ts:17` returns `data: { order }` (full raw order document) in HTTP 200 — an **unauthenticated IDOR** leaking `buyerSnapshot` (`name`, `phone`, `street`, `city`, `distanceMark`), `userId`, items, and totals.
- **Fix**: Capture raw body on webhook route, verify gateway HMAC signature (constant-time compare), enforce event idempotency table, validate amount/currency and order state machine transitions, return minimal `{ status: "received" }` instead of the order document.

### 2. Cross-User Email Verification Bypass (Missing Token Ownership Check)
- **Location**: `src/apis/auth/services/email-verification.service.ts:16-24`
- **Issue**: Calls `findActiveTokenByRaw(verifyCode, "verify")` and verifies `user` without checking `String(code.userId) === String(user._id)`. Any active 6-digit OTP issued to Account A can verify Account B's email.
- **Fix**: Filter token lookup by `{ userId: user._id, type: "verify", ... }` and compare ownership explicitly before marking verified.

### 3. Auth Rate Limiting Disabled / Missing Across Sensitive Endpoints + Missing `trust proxy`
- **Locations**: `src/apis/auth/router/auth.route.ts:26,32,38,40-54`, `src/apis/user/router/user.router.ts:11`, `src/app.ts`
- **Issue**:
  - `authSensitiveLimiter` is commented out on `/register`, `/login`, `/logout` and absent on `/forgot-password`, `/reset-password/:token`, `/send-code-email-verification`, `/email-verification`, and `/user/change-password`.
  - Combined with 6-digit numeric OTPs and no attempt lockout, `/email-verification` is trivially brute-forceable; `/login` allows unlimited credential stuffing; email endpoints allow SMTP bombing.
  - `app.set("trust proxy", ...)` is missing in `src/app.ts`, collapsing `req.ip` to the proxy IP behind a reverse proxy (breaking `refreshLimiter` and `LoginSession.ip`).
- **Fix**: Re-enable and apply strict rate limiters per route, add OTP max-attempt lockout, and configure `trust proxy` appropriately for deployment.

### 4. Predictable OTPs, Unkeyed OTP Hashing & Plaintext OTP Logging
- **Locations**: `src/apis/auth/services/token.service.ts:32,35,54`, `src/utils/hash-with-crypto.ts:2-8`, `src/utils/hash-refresh-token.ts:10-20`, `src/apis/auth/services/email-send-code-verifcation.service.ts:30-31`
- **Issue**:
  - 6-digit OTP uses `Math.random()` (`token.service.ts:32`) instead of `crypto.randomInt(100000, 1000000)`.
  - Verification/reset tokens are hashed with unkeyed SHA-256 (`hashWithCrypto`); a 900k numeric space is trivially reversible offline from a leaked DB.
  - `hash-refresh-token.ts:10-20` silently falls back to unkeyed SHA-256 if `TOKEN_HASH_SECRET` is unset.
  - `email-send-code-verifcation.service.ts:30-31` executes `console.log(emailTemplate); console.log(user.email);`, printing the raw 6-digit OTP and email to stdout.
- **Fix**: Use `crypto.randomInt`, require `TOKEN_HASH_SECRET` at startup, use HMAC-SHA256 for all OTP/token hashes, and delete the `console.log` statements immediately.

### 5. Hardcoded Identical Fallback JWT Secrets + Missing Token `type` Claim + Unpinned Algorithm
- **Locations**: `src/config/environment.ts:9-12`, `src/utils/generate-token.ts:3-8`, `src/utils/jwt-verification.ts:11`
- **Issue**:
  - Both `JWT_SECRET_KEY` and `JWT_REFRESH_SECRET_KEY` default to `"secret-key"`. Missing env vars make tokens forgeable and let refresh tokens act as access tokens.
  - `generateToken` omits a `type: "access" | "refresh"` claim.
  - `jwt.verify` in `jwt-verification.ts:11` does not restrict `algorithms: ["HS256"]`.
- **Fix**: Fail fast at startup if JWT/hash secrets are missing (or weaker than minimum entropy), enforce distinct secrets, include `type` and `jti` claims, and pin `algorithms: ["HS256"]`.

### 6. Deactivated / Soft-Deleted Users Retain Full REST, Refresh & Socket.IO Access
- **Locations**: `src/middlewares/authentication.ts:24-39`, `src/apis/auth/services/refresh.service.ts:53-57`, `src/socket/socket.server.ts:15-39`
- **Issue**:
  - `authentication.ts:26` only checks `if (!currentUser)` — ignores `isActive === false` and `deletedAt !== null` (despite the error message on line 29 claiming it checks active/deleted status).
  - `refresh.service.ts:53-57` also skips `isActive` and `deletedAt` checks.
  - `socket.server.ts:15-39` never queries `User` at all — deactivated/deleted users stay connected over WebSockets.
  - No `passwordChangedAt` vs `decoded.iat` check exists anywhere, so stolen access tokens remain valid until expiry after password reset/change/logout.
- **Fix**: Enforce `isActive: true` and `deletedAt: null` in REST auth, refresh, and Socket.IO handshake; store/check `passwordChangedAt` (or token version) against `decoded.iat`.

### 7. Sensitive PII, Credentials & Reset Token Exposed via Public Swagger UI
- **Locations**: `swagger/swagger-docs.ts:5-8`, `swagger/output.json:52-53,100-101,294,331-332,394-396`, `swagger/e-mall.openapi.json`, `src/app.ts:44`
- **Issue**:
  - `/api-docs` is mounted unconditionally in `src/app.ts:44` (even in production).
  - Both OpenAPI JSON files contain hardcoded real personal PII and secrets (`<redacted email>`, `<redacted phone>`, `<redacted password>`, Mongo ObjectIds, and a 64-hex password reset token baked into `/auth/reset-password/<redacted-token>`).
- **Fix**: Restrict `/api-docs` to non-production (or protect behind admin auth), purge/scrub all personal data, passwords, IDs, and tokens from `swagger/*.json`, and rotate any affected account passwords/tokens.

---

## High Severity

### 8. Missing Express CORS Middleware & Permissive Socket.IO CORS
- **Locations**: `src/app.ts`, `src/socket/socket.server.ts:9-12`
- **Issue**: Express has no `cors` middleware configured (blocking legitimate frontend cross-origin calls), while Socket.IO sets `cors: { origin: true, methods: ["GET", "POST"] }`, reflecting any arbitrary `Origin` header.
- **Fix**: Configure an explicit `CORS_ORIGINS` allowlist in `environment.ts` and apply it consistently to both Express and Socket.IO (with `credentials: true` for refresh cookies).

### 9. Store Owner Can Self-Activate an Unapproved Store
- **Locations**: `src/apis/store/models/store.model.ts:34-37`, `src/apis/store/services/update-store.service.ts:55-57`
- **Issue**: New stores default to `isActive: false`, but `PATCH /store/:storeId/manage/settings` lets any owner set `isActive: true` freely without admin approval.
- **Fix**: Restrict toggling `isActive` (and approval fields) to `Role.ADMIN` only.

### 10. NoSQL Operator Injection & Missing Validation on Store Settings Update
- **Locations**: `src/apis/store/router/store.router.ts:69-74`, `src/apis/store/services/update-store.service.ts:30-33`
- **Issue**: `PATCH /store/:storeId/manage/settings` has **no body validation middleware**. `updateData.name` is passed directly into `Store.findOne({ name: updateData.name, _id: { $ne: store._id } })`. Because `xss.ts` only sanitizes strings and keeps nested objects/keys, sending `{ "name": { "$ne": "" } }` injects a MongoDB operator. `logo`, `openingTime`, `closingTime`, `authorizedBrand`, `categoryId`, and `isActive` also bypass validation.
- **Fix**: Attach a strict Zod validation schema (`validate(updateStoreSchema)`) and whitelist explicitly allowed fields per role.

### 11. Unescaped `new RegExp(...)` ReDoS / Regex Injection
- **Locations**:
  - `src/apis/products-and-variants/services/product.service.ts:127`
  - `src/apis/products-and-variants/services/get-product-by-filters.service.ts:62` (unused duplicate)
  - `src/apis/store/products/services/list-store-products-public.service.ts:21`
  - `src/apis/store/products/services/list-my-store-products.service.ts:27`
  - `src/apis/category/services/category.service.ts:53,99` (e.g., `"C++"` throws `SyntaxError`/500)
- **Fix**: Escape all regex metacharacters with a shared `escapeRegex()` helper and cap search string lengths (or use MongoDB text/Atlas Search indexes).

### 12. Password Reset Session Retention & Token Reuse Race (TOCTOU)
- **Locations**: `src/apis/auth/services/reset-password.service.ts:12-35`, `src/apis/auth/services/request-password-reset.service.ts:12`
- **Issue**:
  - Never calls `logoutAllDevices(user._id)` — stolen refresh tokens survive password reset.
  - Non-atomic token read before slow `bcrypt.hash` + update + delete creates a race window for concurrent reuse of the same reset token.
  - `request-password-reset.service.ts:12` does not invalidate prior unused reset tokens for the same user.
- **Fix**: Invalidate prior unused reset tokens on request, consume the reset token atomically via `findOneAndDelete`/`findOneAndUpdate`, and revoke all `LoginSession`s on password reset.

### 13. Refresh Flow Skips Expiry Check & JWT Verification
- **Location**: `src/apis/auth/services/refresh.service.ts:22-51`
- **Issue**: Never checks `session.expiresAt > new Date()` (relies solely on MongoDB's ~60s background TTL monitor) and never calls `jwt.verify(refreshToken, environment.JWT_REFRESH_SECRET_KEY)`.
- **Fix**: Verify the JWT signature, `type: "refresh"`, `algorithms: ["HS256"]`, and explicitly check `session.expiresAt > new Date()`.

### 14. Express 5 Breaks `xss.ts` and `quickValidate`; `xss.ts` Corrupts Passwords
- **Locations**: `src/middlewares/xss.ts:4-20`, `src/middlewares/quick-validate.middleware.ts:24-56`, `src/app.ts:29,31`
- **Issue**:
  - In Express 5 (`express@^5.2.1`), `req.query` is a getter returning a fresh object per read — mutating `req.query` in both middlewares is silently discarded.
  - Both run at app level before route matching, so `req.params` is always `{}` (no-op; `:token` on `/auth/reset-password/:token` is never validated despite comment in `auth.route.ts:47`).
  - `xss.ts` sanitizes `password`, `oldPassword`, `newPassword`, `confirmPassword`, `confirmNewPassword`, silently mangling valid passwords containing `<` or `>`.
  - `quickValidate` globally forces registration-level password complexity on `/auth/login` and 64-hex format on any `token` field across the API.
- **Fix**: Skip password fields in XSS sanitization, move param/query validation into route-level Zod middlewares (`validateBody`, `validateParams`, `validateQuery`), and remove `quickValidate`.

### 15. Predictable Payment `clientSecret`
- **Location**: `src/apis/order/services/create-payment-intent.service.ts:37`
- **Issue**: `clientSecret` is deterministically `pi_secret_${order._id}` (zero entropy).
- **Fix**: Will be resolved naturally by real gateway integration; meanwhile use `crypto.randomBytes(32).toString("hex")` if keeping a mock for tests.

---

## Medium & Low Severity

| # | Severity | Issue | Location | Fix |
|---|---|---|---|---|
| 16 | Medium | Account/email enumeration (`"User not found"`, `"Invalid password"`, `"Email already verified"`, timing skip of `bcrypt.compare`) | `login.service.ts:15-28`, `request-password-reset.service.ts:9-11`, `email-send-code-verifcation.service.ts:11`, `email-verification.service.ts:10-14` | Return generic responses and perform dummy bcrypt compare when user is missing |
| 17 | Medium | State-mutating `GET /auth/logout` | `src/apis/auth/router/auth.route.ts:38` | Change to `POST /auth/logout` |
| 18 | Medium | `isEmailVerified` never enforced on login or protected endpoints | `login.service.ts`, `authentication.ts` | Decide policy (block login or block checkout until verified) |
| 19 | Medium | Missing `.max(128)` cap on passwords in register/reset/change schemas (CPU DoS / bcrypt 72-byte truncation) | `register.validation.ts:17-22`, `reset-password.validation.ts:4-16`, `change-password.validation.ts:4-23` | Add `.max(128)` (matching `login.validation.ts:12`) |
| 20 | Medium | Premature customer PII exposure (full `buyerSnapshot`) to all `fulfillment` riders for unassigned orders | `src/apis/order/services/get-delivery-orders.service.ts:14-22` | Mask name/phone/street until rider is assigned (show district/city/store count only) |
| 21 | Medium | Public exposure of `GET /categories/:id/usage` (missing auth/admin middleware) | `src/apis/category/router/category.route.ts:30` | Protect with `authorized` + `isAuthorized(Role.ADMIN)` |
| 22 | Medium | Public exposure of inactive stores (`GET /store/:storeId`) and products of inactive/soft-deleted stores (`GET /products`, `GET /products/:slug`, cart/wishlist add) | `get-store-by-id.service.ts:7-17`, `product.service.ts:103,367`, `selectVariant.util.ts:11-14`, `findVariant.util.ts:10-13` | Require parent `Store` to be `isActive: true` and `deletedAt: null` on all public catalog/cart/wishlist queries |
| 23 | Medium | Admin calling `PATCH /delivery/orders/:orderId/assign` without `riderId` assigns the admin as rider without checking `role: Role.FULFILLMENT` | `delivery-actions.service.ts:7-29`, `assign-delivery.validation.ts:4` | Require `riderId` for admins and validate target user has `role: Role.FULFILLMENT`, `isActive: true`, `deletedAt: null` |
| 24 | Low/Med | Missing delivery proof (OTP/PIN, photo, or COD confirmation) & no rate limiting on `/orders`, `/delivery`, `/payments` | `delivery-actions.service.ts:86-93`, `src/app.ts:40-42` | Add delivery confirmation OTP and route rate limiters |
| 25 | Low/Med | Unbounded attribute filter `.passthrough()` (`GET /products`), unbounded notification `limit` (`?limit=999999999`), unbounded cart `quantity`, missing length/format limits on address & store opening/closing times | `product.validation.ts:78-91`, `notification.validation.ts:15-21`, `get-unread-notifications.service.ts:9-12`, `cart.validation.ts:5`, `address.validation.ts:6-31`, `create-store.validation.ts:44-55` | Cap max lengths/limits, enforce `HH:MM` regex, whitelist/bound attribute keys |
| 26 | Low/Med | Missing ObjectId param validation across routers (`cart`, `wish-list`, `category`, `store`, `address`, `order`, `delivery`, `payment`) causing unhandled `BSONError` / `CastError` 500s | `get-user-order.service.ts:10`, `cart.validation.ts:4`, `add-item.ts:4`, `create-order.validation.ts:4`, `assign-delivery.validation.ts:4`, `payment-webhook.validation.ts:4`, module routers | Validate 24-hex ObjectIds with `validateParams` and Zod regex |
