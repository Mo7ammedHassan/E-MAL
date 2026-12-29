import mongoose from "mongoose";
import connectDB from "../db-connect";
import User from "../apis/auth/models/user.model";
import LoginSession from "../apis/auth/models/loginSession.model";
import VerifyTokens from "../apis/auth/models/verify-tokens.model";
import Category from "../apis/category/models/category.model";
import Store from "../apis/store/models/store.model";
import { Product } from "../apis/products-and-variants/model/products-and-variants.model";
import Cart from "../apis/cart/models/cart.model";
import WishList from "../apis/wish-list/models/wish-list.model";
import Address from "../apis/address/model/address.model";
import Order from "../apis/order/models/order.model";
import Payment from "../apis/order/models/payment.model";
import Notification from "../apis/notifications/model/notification.model";
import PushSubscription from "../apis/notifications/model/push-subscription.model";
import Wallet from "../apis/wallet/models/wallet.model";
import WalletTransaction from "../apis/wallet/models/wallet-transaction.model";
import PaymentSplit from "../apis/wallet/models/payment-split.model";
import PayoutMethod from "../apis/wallet/models/payout-method.model";
import PayoutRequest from "../apis/wallet/models/payout-request.model";
import Rating from "../apis/rating/models/rating.model";
import Report from "../apis/report/models/report.model";

const MODELS = [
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
  PushSubscription,
  Wallet,
  WalletTransaction,
  PaymentSplit,
  PayoutMethod,
  PayoutRequest,
  Rating,
  Report,
];

async function run() {
  await connectDB();
  console.log(`Syncing indexes on DB: ${mongoose.connection.name}`);

  for (const Model of MODELS) {
    const dropped = await (Model as any).syncIndexes();
    console.log(
      `  - ${Model.modelName}: synced (dropped: ${dropped.length > 0 ? dropped.join(", ") : "none"})`,
    );
  }

  await mongoose.disconnect();
  console.log("All indexes synced cleanly.");
}

run().catch(async (err) => {
  console.error("Failed to sync indexes:", err);
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  process.exit(1);
});
