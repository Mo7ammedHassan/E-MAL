# E-Mall Workspace Instructions

## Collaboration Style (MANDATORY)
- **Be critical, honest, and direct — NEVER be a yes-man.**
- If the user proposes a flawed, ambiguous, redundant, or risky idea (product rule, schema, API contract, security choice, or architecture), **say clearly that it is wrong**, back it up with concrete evidence from the codebase, explain the tradeoff, and propose the better alternative.
- Record corrected decisions and verified findings in `memory.md` and `memory/*.md`.

## Read First in Every New Session
1. [memory.md](memory.md) — Current backend overview, decisions, and links to detailed memory files.
2. [memory/execution-backlog.md](memory/execution-backlog.md) — Master batched plan:
   - **Part 1 (Batches 1–8):** Real bugs, security issues, and tech debt in existing `src/`.
   - **Part 2 (Batches 9–15 + 15B):** Unimplemented business core (inventory, `store.floor`, delivery fees, wallets/escrow/ledger/commissions, payouts/`Role.ACCOUNTING`/COD settlement, real payment gateway, tests/OpenAPI, deferred `drawio` features, and Store Order Workspace).
   - **Part 3 (Batches 16–19):** Speed, caching, async queue, and observability optimizations.

## Mandatory Per-Batch Execution Workflow
For **every** batch (starting with **Batch 1**):
1. **Implement** the batch cleanly (one batch at a time) by the main agent.
2. **Independent Read-Only Review:** Invoke a **separate read-only subagent** (`research` type — **must NOT edit any files**) to review the batch's exact `git diff`, check for regressions, missed tasks, security issues, type safety, and edge cases.
3. **Fix Findings:** The **main agent** fixes every valid error/issue reported by the reviewer subagent.
4. **Verify:** Run `npx tsc --noEmit` (plus build/tests relevant to that batch) and confirm `0` errors.
5. **Commit:** Create a clean `git commit` for that batch (do NOT `git push` unless the user explicitly asks). Update checkboxes/status in `memory/execution-backlog.md`.

## Important Project Facts (Verified 2026-12-29; Restructured 2026-12-30)
- **Repository layout:** Backend code, tests, OpenAPI specs, and scripts live under `backend/` (run `npm` commands from `backend/`); `frontend/` is reserved for the client web app; shared docs/diagrams/memory live at the repo root.
- **Deployment scope:** User confirmed this project is **not going to production**. Keep advice practical and avoid unnecessary enterprise over-engineering while still writing clean, correct, secure code.
- **TypeScript baseline:** `npx tsc --noEmit` passes with `0` errors (`strict: true`).
- **Git / GitHub state:**
  - Local branch `master` sits at old commit `15c1735`, while `origin/main` (`Mo7ammedHassan/E-MALL`, a **public fork** of `mohamed-saa3d/E-MALL-Back`) sits at `fe082d3`.
  - Local files are **newer** than `origin/main` (18 modified files + 5 new files including `/user` module and `email-verification.validation.ts`), except `package.json` scripts (`build`, `start`, `dev`) exist on `origin/main` and were lost locally.
  - Parent repo `mohamed-saa3d/E-MALL-Back` has a newer commit `697c025` (2026-07-26) refactoring auth folders and Swagger error responses.
  - `swagger/output.json` and `swagger/e-mall.openapi.json` contain hardcoded test/personal email, password, phone, reset token, and 19 expired JWTs (no `.env` values are on GitHub). Never copy those raw values into docs or new files.
- **Store Order Workspace critique (Batch 15B):**
  - Do NOT collapse `pending`, `rejected`, and `cancelled` into one "unfulfilled" bucket (risks preparing cancelled orders).
  - Do NOT conflate store `ready` with rider `picked_up` or customer `delivered`.
  - Keep isolating Store B items, buyer PII, and global totals — **but** expose safe flags (`isCancelled`, `isWaitingCustomer`, `pickupState`, `handedOverAt`).
  - Keep embedded `stores[]` inside `Order` (do NOT split into a separate `StoreOrder` collection prematurely).
