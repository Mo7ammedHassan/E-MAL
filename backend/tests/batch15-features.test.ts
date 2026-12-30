import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import User, { Role } from "../src/apis/auth/models/user.model";
import VerifyTokens, { TokenTypes } from "../src/apis/auth/models/verify-tokens.model";
import { sentSmsInTest } from "../src/apis/auth/services/sms.service";
import { sentEmailsInTest } from "../src/apis/auth/services/email.service";
import {
  sentPushNotificationsInTest,
  waitForPendingExternalNotifications,
} from "../src/apis/notifications/services/external-notification.service";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Address from "../src/apis/address/model/address.model";
import Order from "../src/apis/order/models/order.model";
import Cart from "../src/apis/cart/models/cart.model";
import WishList from "../src/apis/wish-list/models/wish-list.model";
import {
  checkCategoryUsage,
  replaceCategory,
} from "../src/apis/category/services/category.service";
import { createTestUser, resetTestDatabase } from "./helpers/test-db";

const extractSixDigitOtp = (text: string): string => {
  const match = text.match(/\b(\d{6})\b/);
  if (!match) {
    throw new Error(`No 6-digit OTP found in: ${text}`);
  }
  return match[1];
};

const seedCatalogFixture = async () => {
  const owner = await createTestUser({ role: Role.OWNER, name: "Store Owner" });
  const catPrimary = await Category.create({
    name: "Electronics",
    slug: "electronics",
  });
  const catSecondary = await Category.create({
    name: "Accessories",
    slug: "accessories",
  });
  const catReplacement = await Category.create({
    name: "Tech Gadgets",
    slug: "tech-gadgets",
  });

  const store = await Store.create({
    name: "Cairo Tech Hub",
    ownerId: owner.user._id,
    categoryId: catPrimary._id,
    floor: "2",
    isActive: true,
    deletedAt: null,
  } as any);

  const createRes = await request(app)
    .post(`/store/${store._id}/manage/products`)
    .set("Authorization", owner.authHeader)
    .send({
      name: "Wireless Mouse Pro",
      description: "Ergonomic mouse for laptops",
      categoryId: String(catPrimary._id),
      categoryIds: [String(catSecondary._id), String(catPrimary._id)],
      variants: [
        {
          sku: "WM-BLK-01",
          price: 500,
          stock: 10,
          trackInventory: true,
          isDefault: true,
          attributes: [{ name: "color", value: "black" }],
        },
        {
          sku: "WM-WHT-01",
          price: 520,
          stock: 2,
          trackInventory: true,
          isDefault: false,
          attributes: [{ name: "color", value: "white" }],
        },
      ],
    });

  expect(createRes.status).toBe(201);
  const product = createRes.body.data.product;

  return {
    owner,
    catPrimary,
    catSecondary,
    catReplacement,
    store,
    product,
  };
};

describe("Batch 15 deferred features & external notifications", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("enforces VerifyTokens.resendCount, cooldown, and completes phone verification", async () => {
    const user = await createTestUser({ role: Role.USER });

    const firstSend = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", user.authHeader)
      .send({ channel: "sms" });
    expect(firstSend.status).toBe(200);
    expect(firstSend.body.data.resendCount).toBe(0);
    expect(sentSmsInTest).toHaveLength(1);

    // Immediate resend hits 60s cooldown.
    const cooldownRes = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", user.authHeader)
      .send({ channel: "sms" });
    expect(cooldownRes.status).toBe(429);

    // Backdate lastSentAt and exercise resends up to MAX_OTP_RESENDS (5).
    for (let i = 1; i <= 5; i++) {
      await VerifyTokens.updateOne(
        { userId: user.user._id, type: TokenTypes.PHONE_VERIFICATION } as any,
        { $set: { lastSentAt: new Date(Date.now() - 120_000) } },
      );
      const resendRes = await request(app)
        .post("/auth/send-phone-verification")
        .set("Authorization", user.authHeader)
        .send({ channel: "whatsapp" });
      expect(resendRes.status).toBe(200);
      expect(resendRes.body.data.resendCount).toBe(i);
    }

    // 6th resend fails with 429 even after cooldown expires.
    await VerifyTokens.updateOne(
      { userId: user.user._id, type: TokenTypes.PHONE_VERIFICATION } as any,
      { $set: { lastSentAt: new Date(Date.now() - 120_000) } },
    );
    const overLimit = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", user.authHeader)
      .send({ channel: "sms" });
    expect(overLimit.status).toBe(429);

    const latestOtp = extractSixDigitOtp(
      sentSmsInTest[sentSmsInTest.length - 1].message,
    );
    const verifyRes = await request(app)
      .patch("/auth/phone-verification")
      .set("Authorization", user.authHeader)
      .send({ verifyCode: latestOtp });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.isPhoneVerified).toBe(true);

    const updatedUser = await User.findById(user.user._id).lean();
    expect(updatedUser?.isPhoneVerified).toBe(true);

    const reRequest = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", user.authHeader)
      .send({ channel: "sms" });
    expect(reRequest.status).toBe(400);

    // Email verification resend also preserves and increments resendCount instead of deleteMany.
    const unverified = await createTestUser({
      role: Role.USER,
      isEmailVerified: false,
    });
    const emailFirst = await request(app)
      .post("/auth/send-code-email-verification")
      .send({ email: unverified.user.email });
    expect(emailFirst.status).toBe(200);
    await VerifyTokens.updateOne(
      { userId: unverified.user._id, type: TokenTypes.VERIFICATION } as any,
      { $set: { lastSentAt: new Date(Date.now() - 120_000) } },
    );
    const emailSecond = await request(app)
      .post("/auth/send-code-email-verification")
      .send({ email: unverified.user.email });
    expect(emailSecond.status).toBe(200);
    const emailTokenDoc = await VerifyTokens.findOne({
      userId: unverified.user._id,
      type: TokenTypes.VERIFICATION,
    } as any).lean();
    expect(emailTokenDoc?.resendCount).toBe(1);
  });

  it("supports multi-category products, combined category+search filter, usage, and replacement", async () => {
    const { catSecondary, catReplacement, product } =
      await seedCatalogFixture();

    const bySecondaryId = await request(app).get(
      `/products?category=${catSecondary._id}`,
    );
    expect(bySecondaryId.status).toBe(200);
    expect(bySecondaryId.body.data.products).toHaveLength(1);
    expect(bySecondaryId.body.data.products[0].categories).toHaveLength(2);

    const combinedSearch = await request(app).get(
      `/products?category=${catSecondary.slug}&search=Wireless`,
    );
    expect(combinedSearch.status).toBe(200);
    expect(combinedSearch.body.data.products).toHaveLength(1);

    const nonMatchingSearch = await request(app).get(
      `/products?category=${catSecondary.slug}&search=Keyboard`,
    );
    expect(nonMatchingSearch.status).toBe(200);
    expect(nonMatchingSearch.body.data.products).toHaveLength(0);

    const usageBefore = await checkCategoryUsage(catSecondary._id as any);
    expect(usageBefore.productCount).toBe(1);
    expect(usageBefore.isInUse).toBe(true);

    const replaced = await replaceCategory(catSecondary._id as any, {
      replacementCategoryId: catReplacement._id as any,
    });
    expect(replaced.migratedProducts).toBe(1);

    const updatedProduct: any = await Product.findById(product._id).lean();
    const catIdStrs = updatedProduct.categoryIds.map((c: any) => String(c));
    expect(catIdStrs).not.toContain(String(catSecondary._id));
    expect(catIdStrs).toContain(String(catReplacement._id));
    expect(new Set(catIdStrs).size).toBe(catIdStrs.length);
  });

  it("enforces verified-buyer ratings, hides reviewer emails, and recalculates aggregates", async () => {
    const { store, product } = await seedCatalogFixture();
    const buyer = await createTestUser({ role: Role.USER, name: "Verified Buyer" });
    const nonBuyer = await createTestUser({ role: Role.USER, name: "Random User" });

    // Non-buyer cannot rate store or product.
    const blockedStore = await request(app)
      .post("/ratings")
      .set("Authorization", nonBuyer.authHeader)
      .send({ targetType: "store", targetId: String(store._id), rating: 5 });
    expect(blockedStore.status).toBe(403);

    const blockedProduct = await request(app)
      .post("/ratings")
      .set("Authorization", nonBuyer.authHeader)
      .send({ targetType: "product", targetId: String(product._id), rating: 4 });
    expect(blockedProduct.status).toBe(403);

    // Seed a delivered order for the verified buyer containing this store & product.
    const deliveredOrder = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "10 Nile St", city: "Cairo", distanceMark: "Near Metro" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          storeFloorSnapshot: "2",
          status: "ready",
          items: [
            {
              productId: product._id,
              variantId: product.variants[0]._id,
              productNameSnapshot: product.name,
              variantSnapshot: "black",
              quantity: 1,
              unitPrice: 500,
              totalPrice: 500,
            },
          ],
          subtotal: 500,
        },
      ],
      missingItems: [],
      orderStatus: "delivered",
      payment: { method: "cod", status: "paid", processedWebhookEventIds: [] },
      delivery: { status: "delivered", deliveredAt: new Date() },
      totals: { itemsTotal: 500, deliveryFee: 35, grandTotal: 535 },
      statusHistory: [],
    } as any);

    const storeRatingRes = await request(app)
      .post("/ratings")
      .set("Authorization", buyer.authHeader)
      .send({
        targetType: "store",
        targetId: String(store._id),
        orderId: String(deliveredOrder._id),
        rating: 5,
        comment: "Fast pickup!",
      });
    expect(storeRatingRes.status).toBe(201);
    expect(storeRatingRes.body.data.averageRating).toBe(5);
    expect(storeRatingRes.body.data.ratingsCount).toBe(1);

    // Duplicate rating rejected with 409.
    const dupRes = await request(app)
      .post("/ratings")
      .set("Authorization", buyer.authHeader)
      .send({
        targetType: "store",
        targetId: String(store._id),
        rating: 3,
      });
    expect(dupRes.status).toBe(409);

    const productRatingRes = await request(app)
      .post("/ratings")
      .set("Authorization", buyer.authHeader)
      .send({
        targetType: "product",
        targetId: String(product._id),
        rating: 4,
        comment: "Very solid mouse",
      });
    expect(productRatingRes.status).toBe(201);
    expect(productRatingRes.body.data.averageRating).toBe(4);

    // Public list omits reviewer email AND internal orderId.
    const publicStoreRatings = await request(app).get(
      `/ratings/store/${store._id}`,
    );
    expect(publicStoreRatings.status).toBe(200);
    expect(publicStoreRatings.body.data.ratings[0].user.name).toBe("Verified Buyer");
    expect(publicStoreRatings.body.data.ratings[0].user.email).toBeUndefined();
    expect(publicStoreRatings.body.data.ratings[0].orderId).toBeUndefined();

    // Update rating recalculates aggregate.
    const ratingId = productRatingRes.body.data.rating._id;
    const patchRes = await request(app)
      .patch(`/ratings/${ratingId}`)
      .set("Authorization", buyer.authHeader)
      .send({ rating: 2 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.averageRating).toBe(2);

    const prodAfterPatch: any = await Product.findById(product._id).lean();
    expect(prodAfterPatch.averageRating).toBe(2);
    expect(prodAfterPatch.ratingsCount).toBe(1);

    // Delete rating resets aggregate to 0 / 0.
    const delRes = await request(app)
      .delete(`/ratings/${ratingId}`)
      .set("Authorization", buyer.authHeader);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.averageRating).toBe(0);
    expect(delRes.body.data.ratingsCount).toBe(0);
  });

  it("handles moderation reports and admin review queue transitions", async () => {
    const { owner, store, product } = await seedCatalogFixture();
    const customer = await createTestUser({ role: Role.USER });
    const admin = await createTestUser({ role: Role.ADMIN });

    // Owner cannot report their own store/product.
    const selfReport = await request(app)
      .post("/reports")
      .set("Authorization", owner.authHeader)
      .send({
        targetType: "product",
        targetId: String(product._id),
        reason: "spam",
      });
    expect(selfReport.status).toBe(400);

    const reportRes = await request(app)
      .post("/reports")
      .set("Authorization", customer.authHeader)
      .send({
        targetType: "store",
        targetId: String(store._id),
        reason: "misleading_info",
        details: "Wrong floor listed",
      });
    expect(reportRes.status).toBe(201);
    const reportId = reportRes.body.data._id;

    // Duplicate open report rejected.
    const dupReport = await request(app)
      .post("/reports")
      .set("Authorization", customer.authHeader)
      .send({
        targetType: "store",
        targetId: String(store._id),
        reason: "spam",
      });
    expect(dupReport.status).toBe(409);

    // Customer can list own reports, forbidden from admin queue.
    const myReports = await request(app)
      .get("/reports/my")
      .set("Authorization", customer.authHeader);
    expect(myReports.status).toBe(200);
    expect(myReports.body.data.reports).toHaveLength(1);

    const forbiddenAdmin = await request(app)
      .get("/reports/admin")
      .set("Authorization", customer.authHeader);
    expect(forbiddenAdmin.status).toBe(403);

    // Admin lists and resolves report.
    const adminQueue = await request(app)
      .get("/reports/admin?status=pending")
      .set("Authorization", admin.authHeader);
    expect(adminQueue.status).toBe(200);
    expect(adminQueue.body.data.reports).toHaveLength(1);

    const resolveRes = await request(app)
      .patch(`/reports/admin/${reportId}`)
      .set("Authorization", admin.authHeader)
      .send({ status: "resolved", resolutionNote: "Verified floor number" });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.status).toBe("resolved");

    // Already-resolved report cannot be modified again.
    const reReview = await request(app)
      .patch(`/reports/admin/${reportId}`)
      .set("Authorization", admin.authHeader)
      .send({ status: "dismissed" });
    expect(reReview.status).toBe(409);

    // After closure, user can submit a fresh report on the same target.
    const freshReport = await request(app)
      .post("/reports")
      .set("Authorization", customer.authHeader)
      .send({
        targetType: "store",
        targetId: String(store._id),
        reason: "other",
        details: "Follow-up issue",
      });
    expect(freshReport.status).toBe(201);
  });

  it("supports multiple guest sessions, guest cart/wishlist, and merges on login", async () => {
    const { product } = await seedCatalogFixture();
    const variantA = product.variants[0]; // stock 10
    const variantB = product.variants[1]; // stock 2
    const user = await createTestUser({ role: Role.USER });

    // Pre-populate user cart with 1 of variantB so merge caps at stock (2).
    await request(app)
      .post("/cart/item")
      .set("Authorization", user.authHeader)
      .send({ variantId: String(variantB._id), quantity: 1 });

    // Create TWO distinct guest sessions to verify partial unique indexes don't collide.
    const g1 = await request(app).post("/auth/guest");
    const g2 = await request(app).post("/auth/guest");
    expect(g1.status).toBe(201);
    expect(g2.status).toBe(201);
    const token1 = g1.body.data.guestToken;
    const token2 = g2.body.data.guestToken;

    // Add items to both guest carts and guest1 wishlist.
    expect(
      (
        await request(app)
          .post("/cart/item")
          .set("x-guest-session", token1)
          .send({ variantId: String(variantA._id), quantity: 2 })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post("/cart/item")
          .set("x-guest-session", token1)
          .send({ variantId: String(variantB._id), quantity: 2 })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post("/cart/item")
          .set("x-guest-session", token2)
          .send({ variantId: String(variantA._id), quantity: 1 })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post("/wishlist/item")
          .set("x-guest-session", token1)
          .send({ variantId: String(variantA._id) })
      ).status,
    ).toBe(200);

    // Guest cannot checkout directly.
    const guestOrder = await request(app)
      .post("/orders")
      .set("x-guest-session", token1)
      .send({ addressId: String(user.user._id), paymentMethod: "cod" });
    expect(guestOrder.status).toBe(401);

    // Login with x-guest-session merges guest1 cart & wishlist into user and revokes guest1.
    const loginRes = await request(app)
      .post("/auth/login")
      .set("x-guest-session", token1)
      .send({ email: user.user.email, password: user.password });
    expect(loginRes.status).toBe(200);

    const userCartRes = await request(app)
      .get("/cart")
      .set("Authorization", user.authHeader);
    expect(userCartRes.status).toBe(200);
    const itemA = userCartRes.body.data.items.find(
      (i: any) => String(i.variantId) === String(variantA._id),
    );
    const itemB = userCartRes.body.data.items.find(
      (i: any) => String(i.variantId) === String(variantB._id),
    );
    expect(itemA.quantity).toBe(2);
    expect(itemB.quantity).toBe(2); // capped at stock 2 (1 + 2 -> 2)

    const userWishRes = await request(app)
      .get("/wishlist")
      .set("Authorization", user.authHeader);
    expect(userWishRes.body.data.items).toHaveLength(1);

    // Guest1 session is revoked and its cart/wishlist deleted.
    const afterRevoke = await request(app)
      .get("/cart")
      .set("x-guest-session", token1);
    expect(afterRevoke.status).toBe(401);
    expect(await Cart.countDocuments({ sessionId: g1.body.data.sessionId } as any)).toBe(0);
    expect(await WishList.countDocuments({ sessionId: g1.body.data.sessionId } as any)).toBe(0);
  });

  it("manages Web Push subscriptions and dispatches async email/push channels", async () => {
    const { product } = await seedCatalogFixture();
    const customer = await createTestUser({ role: Role.USER });
    const address = await Address.create({
      userId: customer.user._id,
      phone: customer.user.phoneNumber,
      street: "25 Tahrir St",
      city: "Cairo",
      distanceMark: "Beside Bank",
      isDefault: true,
    } as any);

    const subRes = await request(app)
      .post("/notifications/push-subscriptions")
      .set("Authorization", customer.authHeader)
      .send({
        endpoint: "https://fcm.googleapis.com/fcm/send/test-sub-1",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      });
    expect(subRes.status).toBe(201);
    const subId = subRes.body.data._id;

    const listRes = await request(app)
      .get("/notifications/push-subscriptions")
      .set("Authorization", customer.authHeader);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.subscriptions).toHaveLength(1);
    expect(listRes.body.data.subscriptions[0].keys).toBeUndefined();

    // Create an order to trigger order_created notification -> async email + push.
    await request(app)
      .post("/cart/item")
      .set("Authorization", customer.authHeader)
      .send({ variantId: String(product.variants[0]._id), quantity: 1 });

    const orderRes = await request(app)
      .post("/orders")
      .set("Authorization", customer.authHeader)
      .send({ addressId: String(address._id), paymentMethod: "cod" });
    expect(orderRes.status).toBe(201);

    await waitForPendingExternalNotifications();

    const customerPush = sentPushNotificationsInTest.filter(
      (p) => p.userId === String(customer.user._id) && p.type === "order_created",
    );
    const customerEmail = sentEmailsInTest.filter(
      (e) => e.to === customer.user.email && e.subject.includes("Order Confirmed"),
    );
    expect(customerPush).toHaveLength(1);
    expect(customerEmail).toHaveLength(1);

    const delRes = await request(app)
      .delete(`/notifications/push-subscriptions/${subId}`)
      .set("Authorization", customer.authHeader);
    expect(delRes.status).toBe(200);
  });

  it("prevents delivery OTP leakage to email/push and deactivates shared-device endpoints across users", async () => {
    const userA = await createTestUser({ role: Role.USER });
    const userB = await createTestUser({ role: Role.USER });
    const sharedEndpoint = "https://fcm.googleapis.com/fcm/send/shared-device-1";

    const regA = await request(app)
      .post("/notifications/push-subscriptions")
      .set("Authorization", userA.authHeader)
      .send({
        endpoint: sharedEndpoint,
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      });
    expect(regA.status).toBe(201);

    const regB = await request(app)
      .post("/notifications/push-subscriptions")
      .set("Authorization", userB.authHeader)
      .send({
        endpoint: sharedEndpoint,
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u",
          auth: "otherAuthKeyValue1234",
        },
      });
    expect(regB.status).toBe(201);

    const listA = await request(app)
      .get("/notifications/push-subscriptions")
      .set("Authorization", userA.authHeader);
    expect(listA.body.data.subscriptions).toHaveLength(0);

    const listB = await request(app)
      .get("/notifications/push-subscriptions")
      .set("Authorization", userB.authHeader);
    expect(listB.body.data.subscriptions).toHaveLength(1);

    // Exhausting 5 wrong phone OTP attempts cannot bypass the 60s cooldown.
    const sendOtp = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", userA.authHeader)
      .send({ channel: "sms" });
    expect(sendOtp.status).toBe(200);
    for (let i = 0; i < 5; i++) {
      await request(app)
        .patch("/auth/phone-verification")
        .set("Authorization", userA.authHeader)
        .send({ verifyCode: "000000" });
    }
    const immediateAfterLockout = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", userA.authHeader)
      .send({ channel: "sms" });
    expect(immediateAfterLockout.status).toBe(429);

    // Verify delivery OTP notification keeps the raw code out of Email & Web Push.
    const { createNotification } = await import(
      "../src/apis/notifications/services/create-notification.service"
    );
    const { NotificationEntityType, NotificationEvent } = await import(
      "../src/apis/notifications/constants/notification.constants"
    );
    await createNotification({
      recipientId: String(userB.user._id),
      title: "Delivery Confirmation Code",
      message: "Your secret code is 749201.",
      externalMessage: "Your order is on the way. Open the E-Mall app to view your code.",
      type: NotificationEvent.out_for_delivery,
      entityType: NotificationEntityType.order,
      entityId: String(userB.user._id),
    });
    await waitForPendingExternalNotifications();

    const leakedEmail = sentEmailsInTest.find((e) => e.text?.includes("749201"));
    const leakedPush = sentPushNotificationsInTest.find((p) =>
      p.message.includes("749201"),
    );
    expect(leakedEmail).toBeUndefined();
    expect(leakedPush).toBeUndefined();
    expect(
      sentEmailsInTest.some(
        (e) =>
          e.to === userB.user.email &&
          e.text?.includes("Open the E-Mall app to view your code"),
      ),
    ).toBe(true);
  });
});
