import { Router } from "express";
import mongoose from "mongoose";
import environment from "../../../config/environment";
import cacheService from "../../../services/cache.service";
import jobQueue from "../../../services/job-queue.service";
import { getIsShuttingDown } from "../../../services/shutdown-state.service";

export const healthRouter = Router();
export const readyRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (getIsShuttingDown()) {
    res.status(503).json({
      status: "shutting_down",
      uptimeSeconds: Math.round(process.uptime()),
    });
    return;
  }

  res.status(200).json({
    status: "ok",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

const READY_PING_TIMEOUT_MS = 2000;
const READY_PING_CACHE_MS = 2000;
let cachedMongoReady: { ok: boolean; expiresAt: number } | null = null;
let inFlightPing: Promise<boolean> | null = null;

const checkMongoReady = async (): Promise<boolean> => {
  const readyState = mongoose.connection.readyState;
  if (readyState !== 1 || !mongoose.connection.db) {
    cachedMongoReady = null;
    return false;
  }

  const useCache = environment.NODE_ENV !== "test";
  if (useCache && cachedMongoReady && cachedMongoReady.expiresAt > Date.now()) {
    return cachedMongoReady.ok;
  }
  if (useCache && inFlightPing) {
    return inFlightPing;
  }

  const db = mongoose.connection.db;
  const runPing = async (): Promise<boolean> => {
    let pingTimer: NodeJS.Timeout | undefined;
    let ok = false;
    try {
      await Promise.race([
        db.admin().command({ ping: 1, maxTimeMS: 1500 }),
        new Promise<never>((_, reject) => {
          pingTimer = setTimeout(
            () => reject(new Error("MongoDB readiness ping timed out")),
            READY_PING_TIMEOUT_MS,
          );
          pingTimer.unref();
        }),
      ]);
      ok = true;
    } catch {
      ok = false;
    } finally {
      if (pingTimer) clearTimeout(pingTimer);
    }
    if (
      useCache &&
      mongoose.connection.readyState === 1 &&
      mongoose.connection.db === db
    ) {
      cachedMongoReady = { ok, expiresAt: Date.now() + READY_PING_CACHE_MS };
    }
    return ok;
  };

  if (!useCache) {
    return runPing();
  }

  inFlightPing = runPing().finally(() => {
    inFlightPing = null;
  });
  return inFlightPing;
};

readyRouter.get("/", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const shuttingDown = getIsShuttingDown();

  const mongoOk = shuttingDown ? false : await checkMongoReady();
  const ready = !shuttingDown && mongoOk;

  if (environment.NODE_ENV === "production") {
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      checks: {
        mongodb: mongoOk ? "ok" : shuttingDown ? "shutting_down" : "unavailable",
      },
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const cacheMetrics = cacheService.getMetrics();
  const queueMetrics = jobQueue.getMetrics();

  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    checks: {
      mongodb: mongoOk ? "ok" : shuttingDown ? "shutting_down" : "unavailable",
      cache: cacheMetrics.backend,
      queue: queueMetrics.mode,
    },
    metrics: {
      cacheHitRate: cacheMetrics.hitRate,
      queuePending: queueMetrics.pending,
      queueDeadLetterCount: queueMetrics.deadLetterCount,
    },
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});
