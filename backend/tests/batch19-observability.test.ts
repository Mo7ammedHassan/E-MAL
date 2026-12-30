import { execFile } from "child_process";
import { promisify } from "util";
import crypto from "crypto";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, server } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import { setIsShuttingDown } from "../src/services/shutdown-state.service";
import {
  clearSlowQueriesInTest,
  setSlowQueryThresholdForTest,
  slowQueriesInTest,
} from "../src/utils/slow-query-logger";
import { sanitizeLoggedUrl } from "../src/utils/logger";
import {
  TEST_MONGODB_URI,
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const execFileAsync = promisify(execFile);

describe("Batch 19 — Compression, probes, server tuning, slow-query monitor & graceful shutdown", () => {
  beforeEach(async () => {
    setIsShuttingDown(false);
    setSlowQueryThresholdForTest(null);
    clearSlowQueriesInTest();
    await resetTestDatabase();
  });

  afterAll(async () => {
    setIsShuttingDown(false);
    setSlowQueryThresholdForTest(null);
    clearSlowQueriesInTest();
    await disconnectTestDb();
  });

  it("compresses JSON responses > 1KB and respects x-no-compression bypass", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const cat = await Category.create({ name: "CompressCat", slug: "compress-cat" });
    const store = await Store.create({
      name: "Compress Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);

    const longDesc = "Mall product description for gzip compression testing. ".repeat(6);
    for (let i = 0; i < 10; i++) {
      await Product.create({
        name: `Compressed Item ${i}`,
        slug: `compressed-item-${i}`,
        description: longDesc,
        categoryId: cat._id,
        storeId: store._id,
        isActive: true,
        variants: [
          {
            sku: `CMP-${i}`,
            price: 99 + i,
            stock: 5,
            trackInventory: true,
            isDefault: true,
            attributes: [],
          },
        ],
      } as any);
    }

    const compressedRes = await request(app)
      .get("/products?limit=20")
      .set("Accept-Encoding", "gzip");
    expect(compressedRes.status).toBe(200);
    expect(compressedRes.headers["content-encoding"]).toBe("gzip");
    expect(compressedRes.body.data.products.length).toBe(10);

    const bypassedRes = await request(app)
      .get("/products?limit=20")
      .set("Accept-Encoding", "gzip")
      .set("x-no-compression", "1");
    expect(bypassedRes.status).toBe(200);
    expect(bypassedRes.headers["content-encoding"]).toBeUndefined();
  });

  it("exposes /health and /ready probes with no-store and flips to 503 when shutting down", async () => {
    const healthRes = await request(app).get("/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers["cache-control"]).toBe("no-store");
    expect(healthRes.body.status).toBe("ok");

    const readyRes = await request(app).get("/ready");
    expect(readyRes.status).toBe(200);
    expect(readyRes.headers["cache-control"]).toBe("no-store");
    expect(readyRes.body.status).toBe("ready");
    expect(readyRes.body.checks.mongodb).toBe("ok");
    expect(["redis", "memory", "disabled"]).toContain(readyRes.body.checks.cache);
    expect(["bullmq", "memory"]).toContain(readyRes.body.checks.queue);

    try {
      setIsShuttingDown(true);
      const shuttingHealth = await request(app).get("/health");
      expect(shuttingHealth.status).toBe(503);
      expect(shuttingHealth.body.status).toBe("shutting_down");

      const shuttingReady = await request(app).get("/ready");
      expect(shuttingReady.status).toBe(503);
      expect(shuttingReady.body.status).toBe("not_ready");
      expect(shuttingReady.body.checks.mongodb).toBe("shutting_down");
    } finally {
      setIsShuttingDown(false);
    }
  });

  it("configures Node HTTP keep-alive and headers timeouts", () => {
    expect(server.keepAliveTimeout).toBe(65_000);
    expect(server.headersTimeout).toBe(66_000);
  });

  it("redacts reset tokens in path and strips query strings in logged URLs", () => {
    expect(
      sanitizeLoggedUrl("/auth/reset-password/super-secret-token-123?foo=bar"),
    ).toBe("/auth/reset-password/[REDACTED]");
    expect(sanitizeLoggedUrl("/products?search=phone&token=abc")).toBe(
      "/products",
    );
  });

  it("flags synthetic slow MongoDB queries via command monitor and ignores heartbeats", async () => {
    clearSlowQueriesInTest();
    setSlowQueryThresholdForTest(0);
    try {
      await Product.find({}).limit(5).lean();
      await Product.db.db!.admin().ping();
    } finally {
      setSlowQueryThresholdForTest(null);
    }

    const match = slowQueriesInTest.find(
      (q) => q.commandName === "find" && q.collection === "products",
    );
    expect(match).toBeTruthy();
    expect(typeof match!.durationMs).toBe("number");
    expect(match!.durationMs).toBeGreaterThanOrEqual(0);
    expect(slowQueriesInTest.find((q) => q.commandName === "ping")).toBeUndefined();
  });

  it("executes idempotent gracefulShutdown with idle keep-alive socket and live WebSocket client cleanly in <5s", async () => {
    const tsxCli = path.resolve(
      process.cwd(),
      "node_modules",
      "tsx",
      "dist",
      "cli.mjs",
    );
    const script = `
      import http from "http";
      import mongoose from "mongoose";
      import { server, gracefulShutdown } from "./src/app";
      import connectDB from "./src/db-connect";
      import { getIsShuttingDown } from "./src/services/shutdown-state.service";

      (async () => {
        await connectDB();
        await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;

        // Open an idle HTTP/1.1 keep-alive connection (would otherwise block server.close for 65s).
        const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
        await new Promise<void>((resolve, reject) => {
          const req = http.get({ host: "127.0.0.1", port, path: "/health", agent }, (res) => {
            res.resume();
            res.on("end", resolve);
          });
          req.on("error", reject);
        });

        // Open a real Engine.IO WebSocket connection (would deadlock if HTTP drained before Socket.IO).
        const ws = new WebSocket("ws://127.0.0.1:" + port + "/socket.io/?EIO=4&transport=websocket");
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 1000);
          ws.addEventListener("open", () => { clearTimeout(t); resolve(); }, { once: true });
          ws.addEventListener("error", () => { clearTimeout(t); resolve(); }, { once: true });
        });

        const startedAt = Date.now();
        const p1 = gracefulShutdown("SIGTERM");
        const p2 = gracefulShutdown("SIGINT");
        if (p1 !== p2) {
          console.error("gracefulShutdown must be idempotent");
          process.exit(2);
        }
        await p1;
        const elapsedMs = Date.now() - startedAt;
        agent.destroy();
        try { ws.close(); } catch {}

        if (elapsedMs > 5000) {
          console.error("gracefulShutdown took too long", { elapsedMs });
          process.exit(4);
        }
        if (!getIsShuttingDown() || server.listening || mongoose.connection.readyState !== 0) {
          console.error("Incomplete shutdown state", {
            shuttingDown: getIsShuttingDown(),
            listening: server.listening,
            readyState: mongoose.connection.readyState,
          });
          process.exit(3);
        }
        process.exit(0);
      })().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    `;

    const result = await execFileAsync(process.execPath, [tsxCli, "-e", script], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        BACKGROUND_JOBS_ENABLED: "false",
        MONGODB_URI: TEST_MONGODB_URI,
        JWT_SECRET_KEY: crypto.randomBytes(32).toString("hex"),
        JWT_REFRESH_SECRET_KEY: crypto.randomBytes(32).toString("hex"),
        TOKEN_HASH_SECRET: crypto.randomBytes(32).toString("hex"),
      },
      timeout: 15_000,
    });
    expect(result.stderr).toBe("");
  }, 20_000);
});
