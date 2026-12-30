import crypto from "crypto";
import fs from "fs";
import path from "path";
import autocannon from "autocannon";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

// Configure isolated test environment BEFORE loading app / environment.
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.BACKGROUND_JOBS_ENABLED = "false";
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

const TEST_MONGODB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27018/e-mall-test?replicaSet=rs0";

type ProfileName = "load" | "stress" | "spike" | "soak";

interface PerfScenarioResult {
  profile: ProfileName;
  name: string;
  endpoint: string;
  connections: number;
  durationSec: number | null;
  targetRequests: number | null;
  requests: number;
  status2xx: number;
  non2xx: number;
  errors5xx: number;
  errors: number;
  timeouts: number;
  rpsAvg: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  passed: boolean;
}

interface MemorySnapshot {
  stage: string;
  capturedAt: string;
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
}

const toMB = (bytes: number): number =>
  Math.round((bytes / (1024 * 1024)) * 100) / 100;

const captureMemory = (stage: string): MemorySnapshot => {
  const m = process.memoryUsage();
  return {
    stage,
    capturedAt: new Date().toISOString(),
    rssMB: toMB(m.rss),
    heapUsedMB: toMB(m.heapUsed),
    heapTotalMB: toMB(m.heapTotal),
  };
};

const computeNearestRankPercentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.min(idx, sorted.length - 1)] * 100) / 100;
};

const runAutocannon = (
  opts: autocannon.Options,
): Promise<{ result: autocannon.Result; p95Ms: number }> =>
  new Promise((resolve, reject) => {
    const samples: number[] = [];
    const instance = autocannon(opts, (err, result) => {
      if (err) return reject(err);
      samples.sort((a, b) => a - b);
      resolve({
        result,
        p95Ms: computeNearestRankPercentile(samples, 95),
      });
    });
    instance.on(
      "response",
      (
        _client: unknown,
        _statusCode: number,
        _resBytes: number,
        responseTime: number,
      ) => {
        if (Number.isFinite(responseTime)) {
          samples.push(responseTime);
        }
      },
    );
  });

const latencyValue = (
  latency: autocannon.Result["latency"],
  key: "p50" | "p99",
): number => {
  const val = (latency as unknown as Record<string, unknown>)?.[key];
  return typeof val === "number" ? val : 0;
};

const buildMarkdownReport = (report: {
  generatedAt: string;
  nodeVersion: string;
  platform: string;
  dbName: string;
  overallPassed: boolean;
  results: PerfScenarioResult[];
  memorySnapshots: MemorySnapshot[];
  cacheMetrics: Record<string, unknown>;
  queueMetrics: Record<string, unknown>;
  summary: {
    totalRequests: number;
    total2xx: number;
    totalNon2xx: number;
    total5xx: number;
    totalErrors: number;
    totalTimeouts: number;
    peakRps: number;
  };
}): string => {
  const lines: string[] = [];
  lines.push("# E-Mall Performance Test Report (Load / Stress / Spike / Soak)");
  lines.push("");
  lines.push(`- **Generated At:** \`${report.generatedAt}\``);
  lines.push(`- **Runtime:** Node \`${report.nodeVersion}\` on \`${report.platform}\``);
  lines.push(`- **Database:** Isolated local replica set \`${report.dbName}\` (loopback only)`);
  lines.push(`- **Overall Result:** **${report.overallPassed ? "PASS" : "FAIL"}**`);
  lines.push(`- **Total Requests:** \`${report.summary.totalRequests.toLocaleString("en-US")}\` (\`2xx\`: \`${report.summary.total2xx.toLocaleString("en-US")}\`, \`non2xx\`: \`${report.summary.totalNon2xx}\`, \`5xx\`: \`${report.summary.total5xx}\`, \`errors\`: \`${report.summary.totalErrors}\`, \`timeouts\`: \`${report.summary.totalTimeouts}\`)`);
  lines.push(`- **Peak Avg RPS:** \`${report.summary.peakRps}\``);
  lines.push("");

  const profiles: Array<{ id: ProfileName; title: string }> = [
    { id: "load", title: "1. Load Profile (Steady-State Baseline)" },
    { id: "stress", title: "2. Stress Profile (Ramped Concurrency)" },
    { id: "spike", title: "3. Spike Profile (Sudden Burst & Recovery)" },
    { id: "soak", title: "4. Soak Profile (Sustained Load & Memory Stability)" },
  ];

  for (const prof of profiles) {
    lines.push(`## ${prof.title}`);
    lines.push("");
    lines.push("| Scenario | Endpoint | Concurrency | Mode | Requests | 2xx | Non-2xx | 5xx | Errors | Timeouts | Avg RPS | p50 (ms) | p95 (ms) | p99 (ms) | Status |");
    lines.push("| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
    for (const r of report.results.filter((x) => x.profile === prof.id)) {
      const mode = r.durationSec !== null ? `${r.durationSec}s` : `n=${r.targetRequests}`;
      lines.push(
        `| ${r.name} | \`${r.endpoint}\` | ${r.connections} | ${mode} | ${r.requests} | ${r.status2xx} | ${r.non2xx} | ${r.errors5xx} | ${r.errors} | ${r.timeouts} | ${r.rpsAvg} | ${r.p50Ms} | ${r.p95Ms} | ${r.p99Ms} | ${r.passed ? "PASS" : "FAIL"} |`,
      );
    }
    lines.push("");
  }

  lines.push("## Memory Stability (Soak & Lifecycle)");
  lines.push("");
  lines.push("| Stage | Captured At | RSS (MB) | Heap Used (MB) | Heap Total (MB) |");
  lines.push("| --- | --- | ---: | ---: | ---: |");
  for (const snap of report.memorySnapshots) {
    lines.push(
      `| ${snap.stage} | \`${snap.capturedAt}\` | ${snap.rssMB} | ${snap.heapUsedMB} | ${snap.heapTotalMB} |`,
    );
  }
  lines.push("");

  lines.push("## Cache & Queue Metrics");
  lines.push("");
  lines.push("```json");
  lines.push(
    JSON.stringify(
      { cache: report.cacheMetrics, queue: report.queueMetrics },
      null,
      2,
    ),
  );
  lines.push("```");
  lines.push("");
  lines.push("## Notes");
  lines.push("- Mutating workflows (`POST /orders`, `PATCH /store/:id/manage/orders/:id`) run at `connections: 1` against 40 unique pre-seeded buyers/orders each to avoid artificial test-fixture collisions while still measuring real transactional MongoDB writes.");
  lines.push("- Run locally anytime via `npm run perf:suite`.");
  lines.push("");

  return lines.join("\n");
};

async function main() {
  // Lazy-require app and models AFTER setting NODE_ENV=test and ephemeral secrets.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { server, gracefulShutdown } = require("../app");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const environment = require("../config/environment").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const UserMod = require("../apis/auth/models/user.model");
  const User = UserMod.default;
  const Role = UserMod.Role;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Category = require("../apis/category/models/category.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Store = require("../apis/store/models/store.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Product } = require("../apis/products-and-variants/model/products-and-variants.model");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Cart = require("../apis/cart/models/cart.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const WishList = require("../apis/wish-list/models/wish-list.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Address = require("../apis/address/model/address.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Order = require("../apis/order/models/order.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Notification = require("../apis/notifications/model/notification.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Wallet = require("../apis/wallet/models/wallet.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const WalletTransaction = require("../apis/wallet/models/wallet-transaction.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const PaymentSplit = require("../apis/wallet/models/payment-split.model").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ensureSystemWallets } = require("../apis/wallet/services/ledger.service");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cacheService = require("../services/cache.service").default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const jobQueue = require("../services/job-queue.service").default;

  if (process.env.NODE_ENV !== "test") {
    throw new Error("Perf suite refuses to run outside NODE_ENV=test");
  }

  const parsedUri = new URL(TEST_MONGODB_URI);
  const host = parsedUri.hostname.toLowerCase();
  if (
    host !== "127.0.0.1" &&
    host !== "localhost" &&
    host !== "::1" &&
    host !== "[::1]"
  ) {
    throw new Error(
      `Refusing to run destructive perf suite against non-loopback host: ${host}`,
    );
  }

  let overallPassed = true;
  let cacheMetrics: Record<string, unknown> = {};
  let queueMetrics: Record<string, unknown> = {};

  try {
    await mongoose.connect(TEST_MONGODB_URI);
    const dbName = mongoose.connection.name;
    if (!/[-_]test$/i.test(dbName)) {
      throw new Error(
        `Refusing to run perf suite against non-test DB: ${dbName}`,
      );
    }

  const modelsToReset = [
    User,
    Category,
    Store,
    Product,
    Cart,
    WishList,
    Address,
    Order,
    Notification,
    Wallet,
    WalletTransaction,
    PaymentSplit,
  ];
  for (const Model of modelsToReset) {
    await Model.syncIndexes();
    await Model.collection.deleteMany({});
  }
  await cacheService.clearAll();
  cacheService.resetMetrics();
  jobQueue.resetForTest();
  await ensureSystemWallets();

  const passwordHash = await bcrypt.hash("Perf@1234", 4);
  const createUser = async (name: string, role: string, seq: number) => {
    const user = await User.create({
      name,
      email: `perf-${seq}-${Date.now()}@test.eg`.toLowerCase(),
      phoneNumber: `010${String(20000000 + seq).slice(0, 8)}`,
      hashPassword: passwordHash,
      role,
      isActive: true,
      isEmailVerified: true,
      isPhoneVerified: false,
      tokenVersion: 0,
      deletedAt: null,
    });
    await Cart.create({ userId: user._id, items: [] });
    await WishList.create({ userId: user._id, items: [] });
    const token = jwt.sign(
      {
        id: String(user._id),
        role: user.role,
        type: "access",
        tokenVersion: user.tokenVersion,
      },
      environment.JWT_SECRET_KEY,
      { algorithm: "HS256", expiresIn: "30m" },
    );
    return { user, authHeader: `Bearer ${token}` };
  };

  const ownerA = await createUser("Perf Owner A", Role.OWNER, 1);
  const ownerB = await createUser("Perf Owner B", Role.OWNER, 2);
  const readBuyer = await createUser("Perf Reader", Role.USER, 3);

  const catA = await Category.create({
    name: "Perf Electronics",
    slug: "perf-electronics",
  });
  const catB = await Category.create({
    name: "Perf Fashion",
    slug: "perf-fashion",
  });
  const storeA = await Store.create({
    name: "Perf Store A",
    ownerId: ownerA.user._id,
    categoryId: catA._id,
    isActive: true,
    floor: "1",
  });
  const storeB = await Store.create({
    name: "Perf Store B",
    ownerId: ownerB.user._id,
    categoryId: catB._id,
    isActive: true,
    floor: "2",
  });

  const products: any[] = [];
  for (let i = 0; i < 30; i++) {
    const store = i % 2 === 0 ? storeA : storeB;
    const cat = i % 2 === 0 ? catA : catB;
    const p = await Product.create({
      name: `Perf Product ${i}`,
      slug: `perf-product-${i}`,
      description:
        "Catalog product seeded strictly for repeatable load, stress, spike, and soak testing.",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: `PERF-${i}`,
          price: 120 + i * 10,
          stock: 50000,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    });
    products.push(p);
  }

  await Cart.updateOne(
    { userId: readBuyer.user._id },
    {
      $set: {
        items: [
          {
            productId: products[0]._id,
            variantId: products[0].variants[0]._id,
            storeId: storeA._id,
            quantity: 2,
          },
          {
            productId: products[1]._id,
            variantId: products[1].variants[0]._id,
            storeId: storeB._id,
            quantity: 1,
          },
        ],
      },
    },
  );

  // Pre-seed 40 unique buyers for POST /orders (zero overlap).
  const MUTATION_COUNT = 40;
  const orderRequests: autocannon.Request[] = [];
  for (let i = 0; i < MUTATION_COUNT; i++) {
    const buyer = await createUser(`Perf Order Buyer ${i}`, Role.USER, 100 + i);
    const addr = await Address.create({
      userId: buyer.user._id,
      phone: buyer.user.phoneNumber,
      street: `${i + 1} Corniche Rd`,
      city: "Cairo",
      distanceMark: "Gate 2",
      isDefault: true,
    });
    await Cart.updateOne(
      { userId: buyer.user._id },
      {
        $set: {
          items: [
            {
              productId: products[0]._id,
              variantId: products[0].variants[0]._id,
              storeId: storeA._id,
              quantity: 1,
            },
          ],
        },
      },
    );
    orderRequests.push({
      method: "POST",
      path: "/orders",
      headers: {
        "content-type": "application/json",
        authorization: buyer.authHeader,
      },
      body: JSON.stringify({
        addressId: String(addr._id),
        paymentMethod: "cod",
      }),
    });
  }

  // Pre-seed 40 unique pending orders for PATCH /store/:storeId/manage/orders/:orderId (zero overlap).
  const storePatchRequests: autocannon.Request[] = [];
  for (let i = 0; i < MUTATION_COUNT; i++) {
    const ord = await Order.create({
      userId: readBuyer.user._id,
      buyerSnapshot: {
        name: readBuyer.user.name,
        phone: readBuyer.user.phoneNumber,
        address: { street: "10 Nile St", city: "Cairo", distanceMark: "Gate" },
      },
      stores: [
        {
          storeId: storeA._id,
          storeNameSnapshot: storeA.name,
          status: "pending",
          items: [
            {
              productId: products[0]._id,
              variantId: products[0].variants[0]._id,
              productNameSnapshot: products[0].name,
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 120,
              totalPrice: 120,
              inventoryDeducted: true,
            },
          ],
          subtotal: 120,
        },
      ],
      missingItems: [],
      orderStatus: "waiting_store_acceptance",
      payment: {
        method: "cod",
        status: "pending",
        processedWebhookEventIds: [],
      },
      delivery: { status: "none" },
      totals: { itemsTotal: 120, deliveryFee: 35, grandTotal: 155 },
      statusHistory: [],
    });

    storePatchRequests.push({
      method: "PATCH",
      path: `/store/${String(storeA._id)}/manage/orders/${String(ord._id)}`,
      headers: {
        "content-type": "application/json",
        authorization: ownerA.authHeader,
      },
      body: JSON.stringify({ status: "preparing" }),
    });
  }

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addrInfo = server.address();
  const port = typeof addrInfo === "object" && addrInfo ? addrInfo.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const results: PerfScenarioResult[] = [];
  const memorySnapshots: MemorySnapshot[] = [];

  const runScenario = async (params: {
    profile: ProfileName;
    name: string;
    endpoint: string;
    connections: number;
    durationSec?: number;
    targetRequests?: number;
    options: autocannon.Options;
  }) => {
    console.log(`[${params.profile.toUpperCase()}] Running: ${params.name} ...`);
    const { result, p95Ms } = await runAutocannon(params.options);
    const passed =
      result["5xx"] === 0 &&
      result.non2xx === 0 &&
      result.errors === 0 &&
      result.timeouts === 0 &&
      result["2xx"] > 0 &&
      (params.targetRequests === undefined ||
        result["2xx"] === params.targetRequests);

    const row: PerfScenarioResult = {
      profile: params.profile,
      name: params.name,
      endpoint: params.endpoint,
      connections: params.connections,
      durationSec: params.durationSec ?? null,
      targetRequests: params.targetRequests ?? null,
      requests: result.requests.total,
      status2xx: result["2xx"],
      non2xx: result.non2xx,
      errors5xx: result["5xx"],
      errors: result.errors,
      timeouts: result.timeouts,
      rpsAvg: Math.round(result.requests.average * 100) / 100,
      p50Ms: latencyValue(result.latency, "p50"),
      p95Ms,
      p99Ms: latencyValue(result.latency, "p99"),
      passed,
    };
    results.push(row);
    console.log(
      `  -> ${passed ? "PASS" : "FAIL"} | reqs=${row.requests} 2xx=${row.status2xx} rps=${row.rpsAvg} p50=${row.p50Ms}ms p95=${row.p95Ms}ms p99=${row.p99Ms}ms err=${row.errors} to=${row.timeouts}`,
    );
  };

    // Warm caches once before measuring steady-state latency.
    await fetch(`${baseUrl}/products?limit=20`);
    await fetch(`${baseUrl}/cart`, {
      headers: { authorization: readBuyer.authHeader },
    });
    await fetch(`${baseUrl}/store/${String(storeA._id)}/manage/orders/counts`, {
      headers: { authorization: ownerA.authHeader },
    });

    memorySnapshots.push(captureMemory("before_load"));

    // 1. Load Profile
    await runScenario({
      profile: "load",
      name: "Catalog Read",
      endpoint: "GET /products?limit=20",
      connections: 20,
      durationSec: 5,
      options: { url: `${baseUrl}/products?limit=20`, connections: 20, duration: 5 },
    });
    await runScenario({
      profile: "load",
      name: "Cart Read",
      endpoint: "GET /cart",
      connections: 15,
      durationSec: 5,
      options: {
        url: `${baseUrl}/cart`,
        connections: 15,
        duration: 5,
        headers: { authorization: readBuyer.authHeader },
      },
    });
    await runScenario({
      profile: "load",
      name: "Store Order Counts",
      endpoint: "GET /store/:id/manage/orders/counts",
      connections: 10,
      durationSec: 5,
      options: {
        url: `${baseUrl}/store/${String(storeA._id)}/manage/orders/counts`,
        connections: 10,
        duration: 5,
        headers: { authorization: ownerA.authHeader },
      },
    });
    await runScenario({
      profile: "load",
      name: "Order Creation (Tx Write)",
      endpoint: "POST /orders",
      connections: 1,
      targetRequests: MUTATION_COUNT,
      options: {
        url: baseUrl,
        connections: 1,
        amount: MUTATION_COUNT,
        requests: orderRequests,
      },
    });
    await runScenario({
      profile: "load",
      name: "Store Order Update (Write)",
      endpoint: "PATCH /store/:id/manage/orders/:id",
      connections: 1,
      targetRequests: MUTATION_COUNT,
      options: {
        url: baseUrl,
        connections: 1,
        amount: MUTATION_COUNT,
        requests: storePatchRequests,
      },
    });

    // 2. Stress Profile (ramped concurrency)
    for (const c of [25, 50, 100]) {
      await runScenario({
        profile: "stress",
        name: `Products Ramp c=${c}`,
        endpoint: "GET /products?limit=20",
        connections: c,
        durationSec: 4,
        options: { url: `${baseUrl}/products?limit=20`, connections: c, duration: 4 },
      });
    }
    for (const c of [25, 50]) {
      await runScenario({
        profile: "stress",
        name: `Cart Ramp c=${c}`,
        endpoint: "GET /cart",
        connections: c,
        durationSec: 4,
        options: {
          url: `${baseUrl}/cart`,
          connections: c,
          duration: 4,
          headers: { authorization: readBuyer.authHeader },
        },
      });
    }

    // 3. Spike Profile (sudden burst + recovery)
    await runScenario({
      profile: "spike",
      name: "Products Burst c=150",
      endpoint: "GET /products?limit=20",
      connections: 150,
      durationSec: 5,
      options: { url: `${baseUrl}/products?limit=20`, connections: 150, duration: 5 },
    });
    await runScenario({
      profile: "spike",
      name: "Health Burst c=80",
      endpoint: "GET /health",
      connections: 80,
      durationSec: 4,
      options: { url: `${baseUrl}/health`, connections: 80, duration: 4 },
    });
    await runScenario({
      profile: "spike",
      name: "Cart Burst c=60",
      endpoint: "GET /cart",
      connections: 60,
      durationSec: 4,
      options: {
        url: `${baseUrl}/cart`,
        connections: 60,
        duration: 4,
        headers: { authorization: readBuyer.authHeader },
      },
    });
    await runScenario({
      profile: "spike",
      name: "Post-Spike Recovery c=10",
      endpoint: "GET /products?limit=20",
      connections: 10,
      durationSec: 3,
      options: { url: `${baseUrl}/products?limit=20`, connections: 10, duration: 3 },
    });

    // 4. Soak Profile (sustained load + memory stability)
    memorySnapshots.push(captureMemory("before_soak"));
    await runScenario({
      profile: "soak",
      name: "Products Sustained 30s",
      endpoint: "GET /products?limit=20",
      connections: 20,
      durationSec: 30,
      options: { url: `${baseUrl}/products?limit=20`, connections: 20, duration: 30 },
    });
    memorySnapshots.push(captureMemory("mid_soak"));
    await runScenario({
      profile: "soak",
      name: "Cart Sustained 20s",
      endpoint: "GET /cart",
      connections: 15,
      durationSec: 20,
      options: {
        url: `${baseUrl}/cart`,
        connections: 15,
        duration: 20,
        headers: { authorization: readBuyer.authHeader },
      },
    });
    memorySnapshots.push(captureMemory("after_soak"));

    cacheMetrics = cacheService.getMetrics();
    queueMetrics = jobQueue.getMetrics();

    overallPassed = results.every((r) => r.passed);
    const summary = {
      totalRequests: results.reduce((s, r) => s + r.requests, 0),
      total2xx: results.reduce((s, r) => s + r.status2xx, 0),
      totalNon2xx: results.reduce((s, r) => s + r.non2xx, 0),
      total5xx: results.reduce((s, r) => s + r.errors5xx, 0),
      totalErrors: results.reduce((s, r) => s + r.errors, 0),
      totalTimeouts: results.reduce((s, r) => s + r.timeouts, 0),
      peakRps: Math.max(...results.map((r) => r.rpsAvg)),
    };

    const report = {
      generatedAt: new Date().toISOString(),
      nodeVersion: process.version,
      platform: `${process.platform}/${process.arch}`,
      dbName,
      overallPassed,
      summary,
      results,
      memorySnapshots,
      cacheMetrics,
      queueMetrics,
    };

    const outDir = path.resolve(process.cwd(), "reports/performance");
    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, "perf-report.json");
    const mdPath = path.join(outDir, "perf-report.md");

    fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    fs.writeFileSync(mdPath, `${buildMarkdownReport(report)}\n`, "utf-8");

    console.log("\n=== Performance Suite Complete ===");
    console.log(
      `Overall: ${overallPassed ? "PASS" : "FAIL"} | Total Requests: ${summary.totalRequests} | Peak RPS: ${summary.peakRps} | 5xx: ${summary.total5xx} | Errors: ${summary.totalErrors} | Timeouts: ${summary.totalTimeouts}`,
    );
    console.log(`Reports saved:\n  - ${mdPath}\n  - ${jsonPath}`);
  } finally {
    await gracefulShutdown("perf-suite");
  }

  if (!overallPassed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Perf suite failed:", err);
  process.exit(1);
});
