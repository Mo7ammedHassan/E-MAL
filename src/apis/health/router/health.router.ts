import { Router } from "express";
import mongoose from "mongoose";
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

readyRouter.get("/", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const shuttingDown = getIsShuttingDown();
  const readyState = mongoose.connection.readyState;

  let mongoOk = false;
  if (!shuttingDown && readyState === 1 && mongoose.connection.db) {
    let pingTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        mongoose.connection.db.admin().command({ ping: 1, maxTimeMS: 1500 }),
        new Promise<never>((_, reject) => {
          pingTimer = setTimeout(
            () => reject(new Error("MongoDB readiness ping timed out")),
            READY_PING_TIMEOUT_MS,
          );
          pingTimer.unref();
        }),
      ]);
      mongoOk = true;
    } catch {
      mongoOk = false;
    } finally {
      if (pingTimer) clearTimeout(pingTimer);
    }
  }

  const cacheMetrics = cacheService.getMetrics();
  const queueMetrics = jobQueue.getMetrics();
  const ready = !shuttingDown && mongoOk;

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
