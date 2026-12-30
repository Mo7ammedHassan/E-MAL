import crypto from "crypto";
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

interface BenchRow {
  endpoint: string;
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
}

const computeNearestRankPercentile = (
  sorted: number[],
  p: number,
): number => {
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
      (_client: unknown, _statusCode: number, _resBytes: number, responseTime: number) => {
        if (Number.isFinite(responseTime)) {
          samples.push(responseTime);
        }
      },
    );
  });

const percentileFromResult = (
  latency: autocannon.Result["latency"],
  key: "p50" | "p99",
): number => {
  const val = (latency as unknown as Record<string, unknown>)?.[key];
  return typeof val === "number" ? val : 0;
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

  if (process.env.NODE_ENV !== "test") {
    throw new Error("Benchmark refuses to run outside NODE_ENV=test");
  }

  const parsedUri = new URL(TEST_MONGODB_URI);
  const host = parsedUri.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error(
      `Refusing to run destructive benchmark reset against non-loopback host: ${host}`,
    );
  }

  await mongoose.connect(TEST_MONGODB_URI);
  const dbName = mongoose.connection.name;
  if (!dbName.toLowerCase().endsWith("test")) {
    await mongoose.disconnect();
    throw new Error(`Refusing to benchmark against non-test DB: ${dbName}`);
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
  await ensureSystemWallets();

  const passwordHash = await bcrypt.hash("Bench@1234", 4);
  const createUser = async (name: string, role: string, seq: number) => {
    const user = await User.create({
      name,
      email: `bench-${seq}-${Date.now()}@test.eg`.toLowerCase(),
      phoneNumber: `010${String(10000000 + seq).slice(0, 8)}`,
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
      { algorithm: "HS256", expiresIn: "15m" },
    );
    return { user, authHeader: `Bearer ${token}` };
  };

  const owner = await createUser("Bench Owner", Role.OWNER, 1);
  const readBuyer = await createUser("Bench Reader", Role.USER, 2);

  const cat = await Category.create({
    name: "Benchmark Electronics",
    slug: "bench-electronics",
  });
  const store = await Store.create({
    name: "Benchmark Store",
    ownerId: owner.user._id,
    categoryId: cat._id,
    isActive: true,
    floor: "2",
  });

  const products = [];
  for (let i = 0; i < 25; i++) {
    const p = await Product.create({
      name: `Bench Product ${i}`,
      slug: `bench-product-${i}`,
      description:
        "High quality mall catalog product used strictly for repeatable local performance benchmarking.",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: `BENCH-${i}`,
          price: 150 + i * 5,
          stock: 10000,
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
            storeId: store._id,
            quantity: 2,
          },
        ],
      },
    },
  );

  // Pre-seed 30 distinct buyers with populated carts & addresses for POST /orders (0 overlap).
  const ORDER_MUTATION_COUNT = 30;
  const orderRequests: autocannon.Request[] = [];
  for (let i = 0; i < ORDER_MUTATION_COUNT; i++) {
    const buyer = await createUser(`Bench Order Buyer ${i}`, Role.USER, 100 + i);
    const addr = await Address.create({
      userId: buyer.user._id,
      phone: buyer.user.phoneNumber,
      street: `${i + 1} Nile St`,
      city: "Cairo",
      distanceMark: "Gate 1",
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
              storeId: store._id,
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

  // Pre-seed 30 distinct pending orders for PATCH /store/:storeId/manage/orders/:orderId (0 overlap).
  const storePatchRequests: autocannon.Request[] = [];
  for (let i = 0; i < ORDER_MUTATION_COUNT; i++) {
    const ord = await Order.create({
      userId: readBuyer.user._id,
      buyerSnapshot: {
        name: readBuyer.user.name,
        phone: readBuyer.user.phoneNumber,
        address: { street: "10 Nile St", city: "Cairo", distanceMark: "Gate" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          status: "pending",
          items: [
            {
              productId: products[0]._id,
              variantId: products[0].variants[0]._id,
              productNameSnapshot: products[0].name,
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 150,
              totalPrice: 150,
              inventoryDeducted: true,
            },
          ],
          subtotal: 150,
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
      totals: { itemsTotal: 150, deliveryFee: 35, grandTotal: 185 },
      statusHistory: [],
    });

    storePatchRequests.push({
      method: "PATCH",
      path: `/store/${String(store._id)}/manage/orders/${String(ord._id)}`,
      headers: {
        "content-type": "application/json",
        authorization: owner.authHeader,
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

  const toRow = (
    endpoint: string,
    run: { result: autocannon.Result; p95Ms: number },
  ): BenchRow => ({
    endpoint,
    requests: run.result.requests.total,
    status2xx: run.result["2xx"],
    non2xx: run.result.non2xx,
    errors5xx: run.result["5xx"],
    errors: run.result.errors,
    timeouts: run.result.timeouts,
    rpsAvg: Math.round(run.result.requests.average * 100) / 100,
    p50Ms: percentileFromResult(run.result.latency, "p50"),
    p95Ms: run.p95Ms,
    p99Ms: percentileFromResult(run.result.latency, "p99"),
  });

  const rows: BenchRow[] = [];
  let hasFailure = false;

  try {
    // Warm up public catalog & auth caches once before measuring steady-state latency.
    await fetch(`${baseUrl}/products?limit=20`);
    await fetch(`${baseUrl}/cart`, {
      headers: { authorization: readBuyer.authHeader },
    });

    const productsRes = await runAutocannon({
      url: `${baseUrl}/products?limit=20`,
      connections: 10,
      duration: 3,
    });
    rows.push(toRow("GET /products", productsRes));

    const cartRes = await runAutocannon({
      url: `${baseUrl}/cart`,
      connections: 10,
      duration: 3,
      headers: {
        authorization: readBuyer.authHeader,
      },
    });
    rows.push(toRow("GET /cart", cartRes));

    // Keep connections: 1 on stateful mutations so each pre-seeded buyer/order executes exactly once.
    const createOrderRes = await runAutocannon({
      url: baseUrl,
      connections: 1,
      amount: ORDER_MUTATION_COUNT,
      requests: orderRequests,
    });
    rows.push(toRow("POST /orders", createOrderRes));

    const patchStoreOrderRes = await runAutocannon({
      url: baseUrl,
      connections: 1,
      amount: ORDER_MUTATION_COUNT,
      requests: storePatchRequests,
    });
    rows.push(toRow("PATCH /store/:id/manage/orders/:id", patchStoreOrderRes));

    console.log("\n=== E-Mall Load Benchmark (isolated e-mall-test DB) ===");
    console.table(rows);
    const cacheMetrics = cacheService.getMetrics();
    console.log(
      `Cache stats: backend=${cacheMetrics.backend}, hits=${cacheMetrics.hits}, misses=${cacheMetrics.misses}, hitRate=${(cacheMetrics.hitRate * 100).toFixed(1)}%`,
    );

    for (const r of rows) {
      if (
        r.errors5xx > 0 ||
        r.non2xx > 0 ||
        r.errors > 0 ||
        r.timeouts > 0 ||
        r.status2xx === 0
      ) {
        console.error(
          `[FAIL] ${r.endpoint} non2xx=${r.non2xx}, 5xx=${r.errors5xx}, errors=${r.errors}, timeouts=${r.timeouts}, 2xx=${r.status2xx}`,
        );
        hasFailure = true;
      }
    }
    const orderRow = rows.find((r) => r.endpoint === "POST /orders");
    const patchRow = rows.find(
      (r) => r.endpoint === "PATCH /store/:id/manage/orders/:id",
    );
    if (orderRow && orderRow.status2xx !== ORDER_MUTATION_COUNT) {
      console.error(
        `[FAIL] POST /orders expected ${ORDER_MUTATION_COUNT} 2xx responses, got ${orderRow.status2xx}`,
      );
      hasFailure = true;
    }
    if (patchRow && patchRow.status2xx !== ORDER_MUTATION_COUNT) {
      console.error(
        `[FAIL] PATCH /store/:id/manage/orders/:id expected ${ORDER_MUTATION_COUNT} 2xx responses, got ${patchRow.status2xx}`,
      );
      hasFailure = true;
    }
  } finally {
    await gracefulShutdown("benchmark");
  }

  if (hasFailure) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(1);
});
