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
import swaggerDocs from "./config/swagger-docs";
import userRouter from "./apis/user/router/user.router";
import walletRouter from "./apis/wallet/router/wallet.router";
import accountingRouter from "./apis/wallet/router/accounting.router";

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
app.use("/auth", authRouter);
app.use("/user", userRouter);
app.use("/categories", categoryRouter);
app.use("/store", storeRouter);
app.use("/cart", cartRouter);
app.use("/wishlist", wishRouter);
app.use("/products", productRouter);
app.use("/addresses", addressRouter);
app.use("/orders", createAuthLimiter(60), orderRouter);
app.use("/delivery", createAuthLimiter(120), deliveryRouter);
// High ceiling for payment webhooks from gateway static IPs (signature verification is the primary gate).
app.use("/payments", createAuthLimiter(300), paymentRouter);
app.use("/wallets", createAuthLimiter(120), walletRouter);
app.use("/accounting", createAuthLimiter(120), accountingRouter);
app.use("/notifications", notificationRouter);
if (environment.NODE_ENV !== "production") {
  swaggerDocs(app);
}
app.use((req, _res, next) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
});
app.use(globalErrorHandler);

const server = createServer(app);
initSocketServer(server);

async function startServer(): Promise<void> {
  await connectDB();
  server.listen(environment.PORT, () => {
    console.log(`Server running on port ${environment.PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
