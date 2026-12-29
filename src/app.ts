import express from "express";
import { createServer } from "http";
import cors from "cors";
import environment from "./config/environment";
import corsOptions from "./config/cors-options";
import connectDB from "./db-connect";
import xss from "./middlewares/xss";
import helmet from "helmet";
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
import { initSocketServer } from "./socket/socket.server";
import {
  registerBackgroundJobHandlers,
  startBackgroundSchedulers,
} from "./services/background-jobs.service";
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
  express.json({
    limit: "100kb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);
app.use(cookieParser());
app.use(xss);
export const API_ROUTERS = [
  { prefix: "/auth", tag: "Auth", router: authRouter },
  { prefix: "/user", tag: "User", router: userRouter },
  { prefix: "/categories", tag: "Categories", router: categoryRouter },
  { prefix: "/store", tag: "Store", router: storeRouter },
  { prefix: "/cart", tag: "Cart", router: cartRouter },
  { prefix: "/wishlist", tag: "Wishlist", router: wishRouter },
  { prefix: "/products", tag: "Products", router: productRouter },
  { prefix: "/addresses", tag: "Addresses", router: addressRouter },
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
  { prefix: "/notifications", tag: "Notifications", router: notificationRouter },
] as const;

for (const entry of API_ROUTERS) {
  if ("limiterMax" in entry && entry.limiterMax) {
    app.use(entry.prefix, createAuthLimiter(entry.limiterMax), entry.router);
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
initSocketServer(server);
registerBackgroundJobHandlers();

export async function startServer(): Promise<void> {
  await connectDB();
  startBackgroundSchedulers();
  server.listen(environment.PORT, () => {
    console.log(`Server running on port ${environment.PORT}`);
  });
}

export { app, server };

if (require.main === module) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
