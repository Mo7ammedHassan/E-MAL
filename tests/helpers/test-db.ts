import bcrypt from "bcrypt";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import User, { Role } from "../../src/apis/auth/models/user.model";
import LoginSession from "../../src/apis/auth/models/loginSession.model";
import VerifyTokens from "../../src/apis/auth/models/verify-tokens.model";
import Category from "../../src/apis/category/models/category.model";
import Store from "../../src/apis/store/models/store.model";
import { Product } from "../../src/apis/products-and-variants/model/products-and-variants.model";
import Cart from "../../src/apis/cart/models/cart.model";
import WishList from "../../src/apis/wish-list/models/wish-list.model";
import Address from "../../src/apis/address/model/address.model";
import Order from "../../src/apis/order/models/order.model";
import Payment from "../../src/apis/order/models/payment.model";
import Notification from "../../src/apis/notifications/model/notification.model";
import Wallet from "../../src/apis/wallet/models/wallet.model";
import WalletTransaction from "../../src/apis/wallet/models/wallet-transaction.model";
import PaymentSplit from "../../src/apis/wallet/models/payment-split.model";
import PayoutMethod from "../../src/apis/wallet/models/payout-method.model";
import PayoutRequest from "../../src/apis/wallet/models/payout-request.model";
import Rating from "../../src/apis/rating/models/rating.model";
import Report from "../../src/apis/report/models/report.model";
import PushSubscription from "../../src/apis/notifications/model/push-subscription.model";
import { ensureSystemWallets } from "../../src/apis/wallet/services/ledger.service";
import {
  closeEmailTransporter,
  sentEmailsInTest,
} from "../../src/apis/auth/services/email.service";
import { sentSmsInTest } from "../../src/apis/auth/services/sms.service";
import {
  sentPushNotificationsInTest,
  waitForPendingExternalNotifications,
} from "../../src/apis/notifications/services/external-notification.service";
import cacheService from "../../src/services/cache.service";
import jobQueue from "../../src/services/job-queue.service";
import { closeSocketServer } from "../../src/socket/socket.server";
import { attachSlowQueryMonitor } from "../../src/utils/slow-query-logger";
import environment from "../../src/config/environment";

export const TEST_MONGODB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27018/e-mall-test?replicaSet=rs0";

const ALL_MODELS = [
  User,
  LoginSession,
  VerifyTokens,
  Category,
  Store,
  Product,
  Cart,
  WishList,
  Address,
  Order,
  Payment,
  Notification,
  Wallet,
  WalletTransaction,
  PaymentSplit,
  PayoutMethod,
  PayoutRequest,
  Rating,
  Report,
  PushSubscription,
];

let indexesSynced = false;

export const connectTestDb = async () => {
  if (mongoose.connection.readyState === 1) {
    const dbName = mongoose.connection.name;
    if (!dbName.toLowerCase().endsWith("test")) {
      throw new Error(
        `Refusing to run integration tests against non-test DB: ${dbName}`,
      );
    }
    return;
  }

  if (process.env.NODE_ENV !== "test") {
    throw new Error("Test DB helper refuses to run outside NODE_ENV=test");
  }

  await mongoose.connect(TEST_MONGODB_URI, { monitorCommands: true });
  attachSlowQueryMonitor(mongoose.connection);
  const dbName = mongoose.connection.name;
  if (!dbName.toLowerCase().endsWith("test")) {
    await mongoose.disconnect();
    throw new Error(
      `Refusing to run integration tests against non-test DB: ${dbName}`,
    );
  }
};

export const disconnectTestDb = async () => {
  await waitForPendingExternalNotifications();
  await jobQueue.close();
  closeEmailTransporter();
  await closeSocketServer();
  await cacheService.disconnect();
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};

export const resetTestDatabase = async () => {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Test DB reset refuses to run outside NODE_ENV=test");
  }

  await connectTestDb();

  const dbName = mongoose.connection.name;
  if (!dbName.toLowerCase().endsWith("test")) {
    throw new Error(`Unsafe reset blocked on DB: ${dbName}`);
  }

  if (!indexesSynced) {
    // Sync indexes once per test run so transactions never hit missing-collection errors.
    for (const Model of ALL_MODELS) {
      await (Model as any).syncIndexes();
    }
    indexesSynced = true;
  }

  await waitForPendingExternalNotifications();

  for (const Model of ALL_MODELS) {
    await Model.collection.deleteMany({});
  }

  sentEmailsInTest.length = 0;
  sentSmsInTest.length = 0;
  sentPushNotificationsInTest.length = 0;
  await cacheService.clearAll();
  cacheService.resetMetrics();
  jobQueue.resetForTest();
  await ensureSystemWallets();
};

export const createTestUser = async (
  overrides: {
    name?: string;
    email?: string;
    phoneNumber?: string;
    password?: string;
    role?: Role;
    isEmailVerified?: boolean;
    isActive?: boolean;
  } = {},
) => {
  const unique = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const password = overrides.password ?? "Test@1234";
  const hashPassword = await bcrypt.hash(password, 4);
  const role = overrides.role ?? Role.USER;

  const user = await User.create({
    name: overrides.name ?? `Test User ${unique}`,
    email: (overrides.email ?? `u-${unique}@test.eg`).toLowerCase(),
    phoneNumber:
      overrides.phoneNumber ??
      `010${String(Math.floor(10000000 + Math.random() * 89999999))}`,
    hashPassword,
    role,
    isActive: overrides.isActive ?? true,
    isEmailVerified: overrides.isEmailVerified ?? true,
    isPhoneVerified: false,
    tokenVersion: 0,
    deletedAt: null,
  });

  await Cart.create({ userId: user._id, items: [] } as any);
  await WishList.create({ userId: user._id, items: [] } as any);

  const accessToken = jwt.sign(
    {
      id: String(user._id),
      role: user.role,
      type: "access",
      tokenVersion: user.tokenVersion,
    },
    environment.JWT_SECRET_KEY,
    { algorithm: "HS256", expiresIn: "15m" },
  );

  return {
    user,
    password,
    accessToken,
    authHeader: `Bearer ${accessToken}`,
  };
};
