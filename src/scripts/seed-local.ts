import bcrypt from "bcrypt";
import mongoose from "mongoose";
import environment from "../config/environment";
import connectDB from "../db-connect";
import createSlugFromName from "../utils/create-slug-from-name";
import User, { Role } from "../apis/auth/models/user.model";
import LoginSession from "../apis/auth/models/loginSession.model";
import VerifyTokens from "../apis/auth/models/verify-tokens.model";
import Cart from "../apis/cart/models/cart.model";
import WishList from "../apis/wish-list/models/wish-list.model";
import Address from "../apis/address/model/address.model";
import Category from "../apis/category/models/category.model";
import Store from "../apis/store/models/store.model";
import { Product } from "../apis/products-and-variants/model/products-and-variants.model";
import Wallet from "../apis/wallet/models/wallet.model";
import WalletTransaction from "../apis/wallet/models/wallet-transaction.model";
import PaymentSplit from "../apis/wallet/models/payment-split.model";
import PayoutMethod from "../apis/wallet/models/payout-method.model";
import PayoutRequest from "../apis/wallet/models/payout-request.model";
import Order from "../apis/order/models/order.model";
import Payment from "../apis/order/models/payment.model";
import Notification from "../apis/notifications/model/notification.model";
import PushSubscription from "../apis/notifications/model/push-subscription.model";
import Rating from "../apis/rating/models/rating.model";
import Report from "../apis/report/models/report.model";
import { ensureSystemWallets } from "../apis/wallet/services/ledger.service";

const DEFAULT_TEST_PASSWORD = process.env.SEED_PASSWORD || "Test@1234";
const shouldReset = process.argv.includes("--reset");

const USERS_SEED = [
  {
    name: "كريم منصور",
    email: "admin@emall.eg",
    phoneNumber: "01000000001",
    role: Role.ADMIN,
  },
  {
    name: "أحمد الشناوي",
    email: "owner1@emall.eg",
    phoneNumber: "01011112222",
    role: Role.OWNER,
  },
  {
    name: "سارة عبد الرحمن",
    email: "owner2@emall.eg",
    phoneNumber: "01022223333",
    role: Role.OWNER,
  },
  {
    name: "يوسف طارق",
    email: "customer@emall.eg",
    phoneNumber: "01033334444",
    role: Role.USER,
  },
  {
    name: "محمود الجندي",
    email: "rider@emall.eg",
    phoneNumber: "01044445555",
    role: Role.FULFILLMENT,
  },
  {
    name: "نادية فاروق",
    email: "accounting@emall.eg",
    phoneNumber: "01055556666",
    role: Role.ACCOUNTING,
  },
];

async function upsertUser(
  data: (typeof USERS_SEED)[number],
  hashPassword: string,
) {
  let user = await User.findOne({ email: data.email });
  if (!user) {
    user = await User.create({
      ...data,
      hashPassword,
      isActive: true,
      isEmailVerified: true,
      isPhoneVerified: false,
      tokenVersion: 0,
      deletedAt: null,
    });
  }
  await Cart.updateOne(
    { userId: user._id } as any,
    { $setOnInsert: { userId: user._id, items: [] } },
    { upsert: true },
  );
  await WishList.updateOne(
    { userId: user._id } as any,
    { $setOnInsert: { userId: user._id, items: [] } },
    { upsert: true },
  );
  return user;
}

async function upsertCategory(name: string) {
  const slug = createSlugFromName(name);
  let category = await Category.findOne({ slug });
  if (!category) {
    category = await Category.create({ name, slug });
  }
  return category;
}

async function upsertStore(input: {
  name: string;
  ownerId: any;
  categoryId: any;
  openingTime: string;
  closingTime: string;
  authorizedBrand?: string;
  floor?: string;
}) {
  let store = await Store.findOne({ name: input.name });
  if (!store) {
    store = await Store.create({
      ...input,
      isActive: true,
    });
  } else if (input.floor && !store.floor) {
    store.floor = input.floor;
    await store.save();
  }
  return store;
}

async function upsertProduct(input: {
  name: string;
  description: string;
  brand: string;
  categoryId: any;
  storeId: any;
  tags: string[];
  variants: Array<{
    sku: string;
    price: number;
    salePrice?: number;
    saleStartAt?: Date;
    saleEndAt?: Date;
    stock?: number;
    trackInventory?: boolean;
    isDefault: boolean;
    attributes: Array<{ name: string; value: string }>;
  }>;
}) {
  const slug = createSlugFromName(input.name);
  let product = await Product.findOne({ slug, storeId: input.storeId });
  if (!product) {
    const basePrice = Math.min(
      ...input.variants.map((v) => v.salePrice ?? v.price),
    );
    product = await Product.create({
      name: input.name,
      slug,
      description: input.description,
      brand: input.brand,
      categoryId: input.categoryId,
      storeId: input.storeId,
      basePrice,
      tags: input.tags,
      variants: input.variants,
      isActive: true,
      salesCount: 0,
    });
    if (product.variants.length > 0 && product.variants[0]._id) {
      product.defaultVariantId = product.variants[0]._id;
      await product.save();
    }
  }
  return product;
}

async function seed() {
  if (environment.NODE_ENV === "production") {
    throw new Error("Refusing to run local seed script in production mode.");
  }

  await connectDB();

  // Sync all 20 model indexes (ensures old unique VerifyTokens.token index is absent).
  await Promise.all([
    User.syncIndexes(),
    VerifyTokens.syncIndexes(),
    LoginSession.syncIndexes(),
    Category.syncIndexes(),
    Store.syncIndexes(),
    Product.syncIndexes(),
    Cart.syncIndexes(),
    WishList.syncIndexes(),
    Address.syncIndexes(),
    Order.syncIndexes(),
    Payment.syncIndexes(),
    Notification.syncIndexes(),
    PushSubscription.syncIndexes(),
    Wallet.syncIndexes(),
    WalletTransaction.syncIndexes(),
    PaymentSplit.syncIndexes(),
    PayoutMethod.syncIndexes(),
    PayoutRequest.syncIndexes(),
    Rating.syncIndexes(),
    Report.syncIndexes(),
  ]);
  await ensureSystemWallets();

  if (shouldReset) {
    await Promise.all([
      WalletTransaction.collection.deleteMany({}),
      PaymentSplit.collection.deleteMany({}),
      PayoutRequest.deleteMany({}),
      PayoutMethod.deleteMany({}),
      Payment.deleteMany({}),
      Order.deleteMany({}),
      Notification.deleteMany({}),
      PushSubscription.deleteMany({}),
      Rating.deleteMany({}),
      Report.deleteMany({}),
      Wallet.collection.deleteMany({}),
      Product.deleteMany({}),
      Store.deleteMany({}),
      Category.deleteMany({}),
      Address.deleteMany({}),
      Cart.deleteMany({}),
      WishList.deleteMany({}),
      User.deleteMany({}),
      LoginSession.deleteMany({}),
      VerifyTokens.deleteMany({}),
    ]);
    await ensureSystemWallets();
    console.log("Cleared local collections (--reset).");
  }

  // Verify MongoDB multi-document transactions work on the local replica set.
  const txSession = await mongoose.startSession();
  try {
    await txSession.withTransaction(async () => {
      await User.findOne({ email: "__tx_check__" }).session(txSession);
    });
    console.log("Replica set transaction check: OK");
  } finally {
    await txSession.endSession();
  }

  const hashPassword = await bcrypt.hash(
    DEFAULT_TEST_PASSWORD,
    environment.BCRYPT_SALT,
  );

  const users: Record<string, any> = {};
  for (const entry of USERS_SEED) {
    users[entry.email] = await upsertUser(entry, hashPassword);
  }

  const customer = users["customer@emall.eg"];
  const existingAddress = await Address.findOne({
    userId: customer._id,
    street: "15 شارع التحرير",
    distanceMark: "بجوار محطة مترو الدقي",
  } as any);
  if (!existingAddress) {
    await Address.create({
      userId: customer._id,
      street: "15 شارع التحرير",
      city: "القاهرة",
      distanceMark: "بجوار محطة مترو الدقي",
      phone: "01033334444",
      notes: "الدور الرابع شقة 8",
      isDefault: true,
    } as any);
  }

  const electronicsCat = await upsertCategory("موبايلات وإلكترونيات");
  const fashionCat = await upsertCategory("ملابس وأحذية");

  const electronicsStore = await upsertStore({
    name: "الشناوي للإلكترونيات",
    ownerId: users["owner1@emall.eg"]._id,
    categoryId: electronicsCat._id,
    openingTime: "10:00",
    closingTime: "23:00",
    authorizedBrand: "Samsung / Anker",
    floor: "الدور الثاني",
  });

  const fashionStore = await upsertStore({
    name: "خان القطن للملابس",
    ownerId: users["owner2@emall.eg"]._id,
    categoryId: fashionCat._id,
    openingTime: "10:00",
    closingTime: "22:00",
    authorizedBrand: "خان القطن",
    floor: "الدور الأول",
  });

  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await upsertProduct({
    name: "سامسونج جالاكسي A55",
    description: "هاتف سامسونج بشاشة Super AMOLED وضمان محلي سنة.",
    brand: "Samsung",
    categoryId: electronicsCat._id,
    storeId: electronicsStore._id,
    tags: ["موبايل", "سامسونج", "5G"],
    variants: [
      {
        sku: "SHN-A55-128",
        price: 16500,
        stock: 15,
        trackInventory: true,
        isDefault: true,
        attributes: [
          { name: "التخزين", value: "128GB" },
          { name: "اللون", value: "أسود" },
        ],
      },
      {
        sku: "SHN-A55-256",
        price: 18200,
        stock: 10,
        trackInventory: true,
        isDefault: false,
        attributes: [
          { name: "التخزين", value: "256GB" },
          { name: "اللون", value: "أزرق" },
        ],
      },
    ],
  });

  await upsertProduct({
    name: "سماعة أنكر Soundcore R50i",
    description: "سماعة بلوتوث لاسلكية ببطارية تدوم طوال اليوم ومقاومة للماء.",
    brand: "Anker",
    categoryId: electronicsCat._id,
    storeId: electronicsStore._id,
    tags: ["سماعة", "بلوتوث", "أنكر"],
    variants: [
      {
        sku: "SHN-R50I-BLK",
        price: 950,
        salePrice: 850,
        saleStartAt: now,
        saleEndAt: in30Days,
        stock: 25,
        trackInventory: true,
        isDefault: true,
        attributes: [{ name: "اللون", value: "أسود" }],
      },
      {
        sku: "SHN-R50I-WHT",
        price: 950,
        stock: 20,
        trackInventory: true,
        isDefault: false,
        attributes: [{ name: "اللون", value: "أبيض" }],
      },
    ],
  });

  await upsertProduct({
    name: "تيشيرت قطن مصري أوفرسايز",
    description: "تيشيرت صيفي 100% قطن مصري مريح للاستخدام اليومي.",
    brand: "خان القطن",
    categoryId: fashionCat._id,
    storeId: fashionStore._id,
    tags: ["تيشيرت", "قطن مصري", "ملابس"],
    variants: [
      {
        sku: "KHN-TEE-L-WHT",
        price: 420,
        stock: 30,
        trackInventory: true,
        isDefault: true,
        attributes: [
          { name: "المقاس", value: "L" },
          { name: "اللون", value: "أبيض" },
        ],
      },
      {
        sku: "KHN-TEE-XL-NVY",
        price: 420,
        stock: 25,
        trackInventory: true,
        isDefault: false,
        attributes: [
          { name: "المقاس", value: "XL" },
          { name: "اللون", value: "كحلي" },
        ],
      },
    ],
  });

  await upsertProduct({
    name: "كوتشي رياضي يومي",
    description: "حذاء خفيف بنعل مرن ومناسب للمشي والاستخدام اليومي.",
    brand: "خان القطن",
    categoryId: fashionCat._id,
    storeId: fashionStore._id,
    tags: ["كوتشي", "أحذية", "رياضي"],
    variants: [
      {
        sku: "KHN-SNK-42-GRY",
        price: 1150,
        stock: 12,
        trackInventory: true,
        isDefault: true,
        attributes: [
          { name: "المقاس", value: "42" },
          { name: "اللون", value: "رمادي" },
        ],
      },
      {
        sku: "KHN-SNK-43-BLK",
        price: 1150,
        stock: 12,
        trackInventory: true,
        isDefault: false,
        attributes: [
          { name: "المقاس", value: "43" },
          { name: "اللون", value: "أسود" },
        ],
      },
    ],
  });

  const [userCount, catCount, storeCount, productCount, addressCount, verifyIdx] =
    await Promise.all([
      User.countDocuments(),
      Category.countDocuments(),
      Store.countDocuments(),
      Product.countDocuments(),
      Address.countDocuments(),
      mongoose.connection.db!.collection("verifytokens").indexes(),
    ]);

  console.log("Local Egyptian seed complete:", {
    users: userCount,
    categories: catCount,
    stores: storeCount,
    products: productCount,
    addresses: addressCount,
    verifyTokensIndexes: verifyIdx.map((i) => ({
      name: i.name,
      key: i.key,
      unique: Boolean(i.unique),
    })),
  });
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
