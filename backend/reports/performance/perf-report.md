# E-Mall Performance Test Report (Load / Stress / Spike / Soak)

- **Generated At:** `2026-12-29T16:51:05.329Z`
- **Runtime:** Node `v24.2.0` on `win32/x64`
- **Database:** Isolated local replica set `e-mall-test` (loopback only)
- **Overall Result:** **PASS**
- **Total Requests:** `234,403` (`2xx`: `234,403`, `non2xx`: `0`, `5xx`: `0`, `errors`: `0`, `timeouts`: `0`)
- **Peak Avg RPS:** `7963`

## 1. Load Profile (Steady-State Baseline)

| Scenario | Endpoint | Concurrency | Mode | Requests | 2xx | Non-2xx | 5xx | Errors | Timeouts | Avg RPS | p50 (ms) | p95 (ms) | p99 (ms) | Status |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Catalog Read | `GET /products?limit=20` | 20 | 5s | 14300 | 14300 | 0 | 0 | 0 | 0 | 2861 | 6 | 11.21 | 15 | PASS |
| Cart Read | `GET /cart` | 15 | 5s | 1714 | 1714 | 0 | 0 | 0 | 0 | 342.8 | 42 | 53.51 | 75 | PASS |
| Store Order Counts | `GET /store/:id/manage/orders/counts` | 10 | 5s | 3315 | 3315 | 0 | 0 | 0 | 0 | 663 | 14 | 21.12 | 27 | PASS |
| Order Creation (Tx Write) | `POST /orders` | 1 | n=40 | 40 | 40 | 0 | 0 | 0 | 0 | 40 | 16 | 20.76 | 52 | PASS |
| Store Order Update (Write) | `PATCH /store/:id/manage/orders/:id` | 1 | n=40 | 40 | 40 | 0 | 0 | 0 | 0 | 40 | 7 | 8.84 | 11 | PASS |

## 2. Stress Profile (Ramped Concurrency)

| Scenario | Endpoint | Concurrency | Mode | Requests | 2xx | Non-2xx | 5xx | Errors | Timeouts | Avg RPS | p50 (ms) | p95 (ms) | p99 (ms) | Status |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Products Ramp c=25 | `GET /products?limit=20` | 25 | 4s | 12573 | 12573 | 0 | 0 | 0 | 0 | 3143.5 | 7 | 11.1 | 18 | PASS |
| Products Ramp c=50 | `GET /products?limit=20` | 50 | 4s | 13750 | 13750 | 0 | 0 | 0 | 0 | 3438.5 | 13 | 18.91 | 28 | PASS |
| Products Ramp c=100 | `GET /products?limit=20` | 100 | 4s | 13675 | 13675 | 0 | 0 | 0 | 0 | 3419 | 28 | 35.28 | 47 | PASS |
| Cart Ramp c=25 | `GET /cart` | 25 | 4s | 1525 | 1525 | 0 | 0 | 0 | 0 | 381.25 | 64 | 79.12 | 89 | PASS |
| Cart Ramp c=50 | `GET /cart` | 50 | 4s | 1680 | 1680 | 0 | 0 | 0 | 0 | 420 | 115 | 145.9 | 168 | PASS |

## 3. Spike Profile (Sudden Burst & Recovery)

| Scenario | Endpoint | Concurrency | Mode | Requests | 2xx | Non-2xx | 5xx | Errors | Timeouts | Avg RPS | p50 (ms) | p95 (ms) | p99 (ms) | Status |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Products Burst c=150 | `GET /products?limit=20` | 150 | 5s | 16542 | 16542 | 0 | 0 | 0 | 0 | 3309 | 43 | 55.57 | 68 | PASS |
| Health Burst c=80 | `GET /health` | 80 | 4s | 31840 | 31840 | 0 | 0 | 0 | 0 | 7963 | 9 | 15.41 | 18 | PASS |
| Cart Burst c=60 | `GET /cart` | 60 | 4s | 1500 | 1500 | 0 | 0 | 0 | 0 | 375 | 159 | 182.18 | 200 | PASS |
| Post-Spike Recovery c=10 | `GET /products?limit=20` | 10 | 3s | 9950 | 9950 | 0 | 0 | 0 | 0 | 3317.67 | 2 | 4.24 | 7 | PASS |

## 4. Soak Profile (Sustained Load & Memory Stability)

| Scenario | Endpoint | Concurrency | Mode | Requests | 2xx | Non-2xx | 5xx | Errors | Timeouts | Avg RPS | p50 (ms) | p95 (ms) | p99 (ms) | Status |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Products Sustained 30s | `GET /products?limit=20` | 20 | 30s | 102320 | 102320 | 0 | 0 | 0 | 0 | 3411.54 | 5 | 8.53 | 11 | PASS |
| Cart Sustained 20s | `GET /cart` | 15 | 20s | 9639 | 9639 | 0 | 0 | 0 | 0 | 481.95 | 30 | 38.94 | 47 | PASS |

## Memory Stability (Soak & Lifecycle)

| Stage | Captured At | RSS (MB) | Heap Used (MB) | Heap Total (MB) |
| --- | --- | ---: | ---: | ---: |
| before_load | `2026-12-29T16:49:21.821Z` | 242.85 | 109.36 | 196.32 |
| before_soak | `2026-12-29T16:50:15.185Z` | 571.41 | 135.44 | 231.08 |
| mid_soak | `2026-12-29T16:50:45.256Z` | 541.7 | 122.55 | 233.57 |
| after_soak | `2026-12-29T16:51:05.328Z` | 540.66 | 236.1 | 344.08 |

## Cache & Queue Metrics

```json
{
  "cache": {
    "hits": 202953,
    "misses": 163,
    "sets": 163,
    "invalidations": 163,
    "hitRate": 0.9992,
    "backend": "memory"
  },
  "queue": {
    "mode": "memory",
    "enqueued": 40,
    "completed": 40,
    "retried": 0,
    "failed": 0,
    "deadLetterCount": 0,
    "pending": 0
  }
}
```

## Notes
- Mutating workflows (`POST /orders`, `PATCH /store/:id/manage/orders/:id`) run at `connections: 1` against 40 unique pre-seeded buyers/orders each to avoid artificial test-fixture collisions while still measuring real transactional MongoDB writes.
- Run locally anytime via `npm run perf:suite`.

