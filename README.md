# E-Mall

Multi-store mall e-commerce platform organized into separate `backend/` and `frontend/` directories.

- **`backend/`** — Express 5 + TypeScript (`strict: true`) + Mongoose 9 + Zod 4 + Socket.IO API (multi-store carts, split orders, inventory reservations, delivery OTP, double-entry wallets/escrow/ledger/commissions, payouts, COD settlement, guest sessions, caching, async job queue).
- **`frontend/`** — Reserved for the client web application (see [frontend/README.md](frontend/README.md)).
- **`docs/` & `drawio/`** — Visual flow guide, interactive 115-API canvas, overview diagram, and Draw.io XML.

## Prerequisites

- **Node.js** `>= 20`
- **MongoDB** `>= 7` running as a **Replica Set** (required for multi-document transactions) — either local via `npm run db:local` or MongoDB Atlas
- **Redis** *(optional)* — falls back cleanly to bounded in-memory caching and an in-process async queue when `REDIS_URL` is empty

## Quick Start (Fresh Clone)

```bash
git clone https://github.com/Mo7ammedHassan/E-MAL.git
cd E-MAL/backend
npm install
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

1. **Start local MongoDB (Replica Set `rs0` on `127.0.0.1:27018`)** in its own terminal (from `backend/`):
   ```bash
   npm run db:local
   ```
   > Auto-detects `mongod` on `PATH`, `MONGOD_PATH`, or `C:\Program Files\MongoDB\Server\*\bin\mongod.exe`, and initializes `rs0` automatically on first run.

2. **Seed sample local data** *(optional)*:
   ```bash
   npm run db:seed
   ```

3. **Run the API in dev mode**:
   ```bash
   npm run dev
   ```
   The server starts at `http://localhost:4000` (health check: `GET /health`, readiness: `GET /ready`).

> **Zero external keys required locally:** `PAYMENT_GATEWAY_MODE`, `SMS_PROVIDER_MODE`, and `PUSH_PROVIDER_MODE` all default to `sandbox` in `backend/.env.example`.

## Backend Scripts (run inside `backend/`)

| Command | Description |
| --- | --- |
| `npm run dev` | Start dev server with hot reload (`tsx watch`) |
| `npm run build` | Compile TypeScript to `backend/dist/` and copy email templates |
| `npm start` | Run compiled production build (`dist/app.js`) |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm test` | Run full Vitest integration test suite (**23 files / 84 tests**, uses `e-mall-test` DB) |
| `npm run db:local` | Start local MongoDB Replica Set (`rs0`, port `27018`) |
| `npm run db:seed` | Seed sample stores, categories, products, and users |
| `npm run db:sync-indexes` | Sync all Mongoose indexes |
| `npm run db:audit-plans` | Run `explain("executionStats")` plan audit on hot queries |
| `npm run openapi:generate` | Regenerate `backend/swagger/e-mall.openapi.json` (96 paths / 115 operations) |
| `npm run perf:bench` / `npm run perf:suite` | Run `autocannon` load / stress / spike / soak benchmarks |

## Security Highlights

- **Auth & Sessions:** HS256 JWTs with distinct `>=32`-char secrets, `tokenVersion` revocation, atomic refresh rotation with reuse detection, Socket.IO disconnect on revocation/JWT expiry, and atomic OTP attempt limits (`timingSafeEqual`).
- **Rate Limiting:** Applied across all mounted routers (dedicated per-route buckets on `/auth` and `/user`, probe-safe windows on `/health` and `/ready`).
- **Input & Injection Protection:** Global Express 5-safe NoSQL operator & prototype-pollution key guard (`nosql-sanitize.middleware.ts`), `$literal` aggregation filters, `xss` sanitization, strict `http(s)` URL validation (no `javascript:`, `data:`, or embedded `user:pass@` credentials), and bounded Zod schemas/error output.
- **Payments & Ledger:** HMAC-SHA256 webhook verification bound strictly to signed `signatureKeys`, late-capture escrow recovery, idempotent refunds, transactional double-entry wallet ledger, and serialized COD cash-in-hand cap checks.
- **Dependencies:** `npm audit` reports **0 vulnerabilities**.

## API Documentation & Flow Diagrams

- **Interactive Swagger UI (dev only):** `http://localhost:4000/api-docs`
- **OpenAPI 3.1 Spec:** [backend/swagger/e-mall.openapi.json](backend/swagger/e-mall.openapi.json)
- **Visual Flow Guide:** [docs/e-mall-flow-guide.md](docs/e-mall-flow-guide.md)
- **Interactive API Canvas (115 endpoints):** [docs/e-mall-api-canvas.html](docs/e-mall-api-canvas.html)
- **Overview Diagram:** [docs/e-mall-complete-flow.png](docs/e-mall-complete-flow.png)
- **Draw.io XML:** [drawio/e-mall-complete-api-flow.drawio](drawio/e-mall-complete-api-flow.drawio)

## License

ISC
