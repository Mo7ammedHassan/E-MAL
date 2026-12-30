import express from "express";
import { createServer } from "http";
import cors from "cors";
import compression from "compression";
import mongoose from "mongoose";
import environment from "./config/environment";
import corsOptions from "./config/cors-options";
import connectDB from "./db-connect";
import xss from "./middlewares/xss";
import nosqlSanitize from "./middlewares/nosql-sanitize.middleware";
import helmet from "helmet";
import logger, { httpLogger } from "./utils/logger";
import cacheService from "./services/cache.service";
import jobQueue from "./services/job-queue.service";
import { closeEmailTransporter } from "./apis/auth/services/email.service";
import { waitForPendingExternalNotifications } from "./apis/notifications/services/external-notification.service";
import { setIsShuttingDown } from "./services/shutdown-state.service";
import { healthRouter, readyRouter } from "./apis/health/router/health.router";
import authRouter from "./apis/auth/router/auth.route";
import categoryRouter from "./apis/category/router/category.route";
import cookieParser from "cookie-parser";
import globalErrorHandler from "./middlewares/global-error-handling.middleware";
import { createAuthLimiter } from "./middlewares/auth-rate-limit";
import AppError from "./utils/app-error";
import storeRouter from "./apis/store/router/store.router";
import cartRouter from "./apis/cart/router/cart.router";
import wishRouter from "./apis/wish-list/router/wish-list.router";
import productRouter from "./apis/products-and-variants/router/product.router";
import addressRouter from "./apis/address/router/address.router";
import orderRouter from "./apis/order/router/order.router";
import deliveryRouter from "./apis/order/router/delivery.router";
import paymentRouter from "./apis/order/router/payment.router";
import notificationRouter from "./apis/notifications/router/notification.router";
import {
  registerBackgroundJobHandlers,
  startBackgroundSchedulers,
  stopBackgroundSchedulers,
} from "./services/background-jobs.service";
import {
  closeSocketServer,
  getSocketServer,
  initSocketServer,
} from "./socket/socket.server";
import swaggerDocs from "./config/swagger-docs";
import userRouter from "./apis/user/router/user.router";
import walletRouter from "./apis/wallet/router/wallet.router";
import accountingRouter from "./apis/wallet/router/accounting.router";
import ratingRouter from "./apis/rating/router/rating.router";
import reportRouter from "./apis/report/router/report.router";

const app = express();
app.set("trust proxy", environment.TRUST_PROXY);
app.use(cors(corsOptions));
app.use(helmet());
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      if (req.headers["x-no-compression"]) return false;
      return compression.filter(req, res);
    },
  }),
);
app.use(httpLogger);
app.use(
  express.json({
    limit: "100kb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);
app.use(cookieParser());
app.use(nosqlSanitize);
app.use(xss);
export const API_ROUTERS = [
  {
    prefix: "/health",
    tag: "Health",
    limiterMax: 120,
    limiterWindowMs: 60_000,
    router: healthRouter,
  },
  {
    prefix: "/ready",
    tag: "Health",
    limiterMax: 60,
    limiterWindowMs: 60_000,
    router: readyRouter,
  },
  { prefix: "/auth", tag: "Auth", router: authRouter },
  { prefix: "/user", tag: "User", router: userRouter },
  {
    prefix: "/categories",
    tag: "Categories",
    limiterMax: 300,
    router: categoryRouter,
  },
  { prefix: "/store", tag: "Store", limiterMax: 180, router: storeRouter },
  { prefix: "/cart", tag: "Cart", limiterMax: 180, router: cartRouter },
  {
    prefix: "/wishlist",
    tag: "Wishlist",
    limiterMax: 180,
    router: wishRouter,
  },
  {
    prefix: "/products",
    tag: "Products",
    limiterMax: 300,
    router: productRouter,
  },
  {
    prefix: "/addresses",
    tag: "Addresses",
    limiterMax: 120,
    router: addressRouter,
  },
  {
    prefix: "/orders",
    tag: "Orders",
    limiterMax: 60,
    router: orderRouter,
  },
  {
    prefix: "/delivery",
    tag: "Delivery",
    limiterMax: 120,
    router: deliveryRouter,
  },
  // High ceiling for payment webhooks from gateway static IPs (signature verification is the primary gate).
  {
    prefix: "/payments",
    tag: "Payments",
    limiterMax: 300,
    router: paymentRouter,
  },
  {
    prefix: "/wallets",
    tag: "Wallets",
    limiterMax: 120,
    router: walletRouter,
  },
  {
    prefix: "/accounting",
    tag: "Accounting",
    limiterMax: 120,
    router: accountingRouter,
  },
  { prefix: "/ratings", tag: "Ratings", limiterMax: 60, router: ratingRouter },
  { prefix: "/reports", tag: "Reports", limiterMax: 60, router: reportRouter },
  {
    prefix: "/notifications",
    tag: "Notifications",
    limiterMax: 180,
    router: notificationRouter,
  },
] as const;

for (const entry of API_ROUTERS) {
  if ("limiterMax" in entry && entry.limiterMax) {
    const windowMs =
      "limiterWindowMs" in entry ? entry.limiterWindowMs : undefined;
    app.use(
      entry.prefix,
      createAuthLimiter(entry.limiterMax, windowMs),
      entry.router,
    );
  } else {
    app.use(entry.prefix, entry.router);
  }
}
if (environment.NODE_ENV !== "production") {
  swaggerDocs(app);
}
app.use((req, _res, next) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
});
app.use(globalErrorHandler);

const server = createServer(app);
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
initSocketServer(server);
registerBackgroundJobHandlers();

let shutdownPromise: Promise<void> | null = null;

export function gracefulShutdown(signal = "SIGTERM"): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise;
  }

  shutdownPromise = (async () => {
    setIsShuttingDown(true);
    logger.info({ signal }, "Graceful shutdown initiated");

    stopBackgroundSchedulers();

    // Stop accepting new HTTP connections and drop idle keep-alive sockets immediately
    // so Node does not hang for keepAliveTimeout (65s) during shutdown.
    let httpClosePromise: Promise<void> | null = null;
    if (server.listening) {
      server.closeIdleConnections?.();
      httpClosePromise = new Promise<void>((resolve) => {
        server.close((err) => {
          if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
            logger.error({ err }, "Error closing HTTP server");
          }
          resolve();
        });
      });
    }

    // Close Socket.IO BEFORE awaiting HTTP drain so upgraded WebSocket clients
    // never deadlock server.close().
    await closeSocketServer().catch((err) => {
      logger.error({ err }, "Error closing Socket.IO server");
    });

    if (httpClosePromise) {
      server.closeIdleConnections?.();
      const forceCloseMs = Math.max(1000, environment.SHUTDOWN_TIMEOUT_MS - 3000);
      const forceCloseTimer = setTimeout(() => {
        server.closeAllConnections?.();
      }, forceCloseMs);
      forceCloseTimer.unref();
      try {
        await httpClosePromise;
      } finally {
        clearTimeout(forceCloseTimer);
      }
    }

    await jobQueue.close().catch((err) => {
      logger.error({ err }, "Error closing job queue");
    });

    await waitForPendingExternalNotifications().catch((err) => {
      logger.error({ err }, "Error draining external notifications");
    });

    try {
      closeEmailTransporter();
    } catch (err) {
      logger.error({ err }, "Error closing email transporter");
    }

    await cacheService.disconnect().catch((err) => {
      logger.error({ err }, "Error disconnecting cache service");
    });

    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch((err) => {
        logger.error({ err }, "Error disconnecting MongoDB");
      });
    }

    logger.info({ signal }, "Graceful shutdown completed");
  })();

  return shutdownPromise;
}

export async function startServer(): Promise<void> {
  setIsShuttingDown(false);
  shutdownPromise = null;
  if (!getSocketServer()) {
    initSocketServer(server);
  }
  await connectDB();
  startBackgroundSchedulers();
  await new Promise<void>((resolve) => {
    server.listen(environment.PORT, () => {
      logger.info({ port: environment.PORT }, "Server running");
      resolve();
    });
  });
}

export { app, server };

if (require.main === module) {
  let forceTimer: NodeJS.Timeout | null = null;
  const handleSignal = (signal: NodeJS.Signals) => {
    if (!forceTimer) {
      forceTimer = setTimeout(() => {
        logger.error({ signal }, "Graceful shutdown timed out, forcing exit");
        process.exit(1);
      }, environment.SHUTDOWN_TIMEOUT_MS);
      forceTimer.unref();
    }

    gracefulShutdown(signal)
      .then(() => {
        if (forceTimer) clearTimeout(forceTimer);
        process.exit(0);
      })
      .catch((err) => {
        if (forceTimer) clearTimeout(forceTimer);
        logger.error({ err, signal }, "Graceful shutdown failed");
        process.exit(1);
      });
  };

  // Use process.on so a second signal mid-shutdown never kills Node prematurely.
  process.on("SIGTERM", () => handleSignal("SIGTERM"));
  process.on("SIGINT", () => handleSignal("SIGINT"));

  startServer().catch((err) => {
    logger.fatal({ err }, "Failed to start server");
    process.exit(1);
  });
}
