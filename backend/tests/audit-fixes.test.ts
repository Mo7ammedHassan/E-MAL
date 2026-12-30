import fs from "fs";
import path from "path";
import crypto from "crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import User, { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Order from "../src/apis/order/models/order.model";
import Notification from "../src/apis/notifications/model/notification.model";
import { NotificationEvent } from "../src/apis/notifications/constants/notification.constants";
import createNewStore from "../src/apis/store/services/create-store.service";
import {
  generateDeliveryOtp,
  updateOrderDeliveryStatus,
} from "../src/apis/order/services/update-order-delivery-status.service";
import { handlePaymentWebhook } from "../src/apis/order/services/handle-payment-webhook.service";
import { waitForPendingExternalNotifications } from "../src/apis/notifications/services/external-notification.service";
import jobQueue from "../src/services/job-queue.service";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

describe("Full Audit Fixes & Enriched OpenAPI Parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("handles Express 5 undefined req.body on optional-body routes", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const cat = await Category.create({ name: "Misc", slug: "misc" });
    const store = await Store.create({
      name: "Misc Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod = await Product.create({
      name: "Bottle",
      slug: "bottle",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "BTL-1",
          price: 50,
          stock: 10,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    } as any);

    const addr = await Address.create({
      userId: buyer.user._id,
      phone: buyer.user.phoneNumber,
      street: "1 Tahrir",
      city: "Cairo",
      distanceMark: "Square",
      isDefault: false,
    } as any);

    // 1. POST /auth/send-phone-verification with NO body at all (defaults to sms).
    const phoneRes = await request(app)
      .post("/auth/send-phone-verification")
      .set("Authorization", buyer.authHeader);
    expect(phoneRes.status).toBe(200);

    // 2. PATCH /addresses/:id/default with NO body at all.
    const defaultAddrRes = await request(app)
      .patch(`/addresses/${addr._id}/default`)
      .set("Authorization", buyer.authHeader);
    expect(defaultAddrRes.status).toBe(200);

    // 3. PATCH /cart/item/:variantId/decrease with NO body at all (defaults to qty 1).
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prod.variants[0]._id), quantity: 2 });

    const decRes = await request(app)
      .patch(`/cart/item/${prod.variants[0]._id}/decrease`)
      .set("Authorization", buyer.authHeader);
    expect(decRes.status).toBe(200);
    const cartRes = await request(app)
      .get("/cart")
      .set("Authorization", buyer.authHeader);
    expect(cartRes.status).toBe(200);
    expect(cartRes.body.data.items[0].quantity).toBe(1);
  });

  it("blocks assigning a new store to a deactivated or soft-deleted user", async () => {
    const cat = await Category.create({ name: "Fashion", slug: "fashion" });
    const inactive = await createTestUser({ role: Role.USER, isActive: false });
    const deleted = await createTestUser({ role: Role.USER });
    await User.updateOne(
      { _id: deleted.user._id },
      { $set: { deletedAt: new Date() } },
    );

    await expect(
      createNewStore({
        email: inactive.user.email,
        name: "Inactive Shop",
        categoryId: cat._id as any,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      createNewStore({
        email: deleted.user.email,
        name: "Deleted Shop",
        categoryId: cat._id as any,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("does not burn a delivery OTP attempt when COD codCashReceived is missing, and emits order_delivered notification on success", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const rider = await createTestUser({ role: Role.FULFILLMENT });
    const cat = await Category.create({ name: "Shoes", slug: "shoes" });
    const store = await Store.create({
      name: "Shoes Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod = await Product.create({
      name: "Sneaker",
      slug: "sneaker",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "SNK-1",
          price: 300,
          stock: 5,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    } as any);

    const otp = generateDeliveryOtp();
    const order = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "7 St", city: "Cairo", distanceMark: "Gate" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          status: "ready",
          storeFulfillmentStatus: "picked_up",
          items: [
            {
              productId: prod._id,
              variantId: prod.variants[0]._id,
              productNameSnapshot: prod.name,
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 300,
              totalPrice: 300,
              inventoryDeducted: true,
            },
          ],
          subtotal: 300,
        },
      ],
      missingItems: [],
      orderStatus: "out_for_delivery",
      payment: { method: "cod", status: "pending", processedWebhookEventIds: [] },
      delivery: {
        status: "on_the_way",
        riderId: rider.user._id,
        confirmationOtpHash: otp.hash,
        confirmationOtpExpiresAt: otp.expiresAt,
        confirmationOtpAttempts: 0,
      },
      totals: { itemsTotal: 300, deliveryFee: 35, grandTotal: 335 },
      statusHistory: [],
    } as any);

    // Missing codCashReceived must fail with 400 AND leave confirmationOtpAttempts at 0.
    await expect(
      updateOrderDeliveryStatus({
        orderId: order._id as any,
        status: "delivered",
        actorId: rider.user._id as any,
        actorRole: Role.FULFILLMENT,
        confirmationCode: otp.code,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const afterFail: any = await Order.findById(order._id).lean();
    expect(afterFail.delivery.confirmationOtpAttempts).toBe(0);

    // Now succeed with codCashReceived: true -> order_delivered notification emitted.
    await updateOrderDeliveryStatus({
      orderId: order._id as any,
      status: "delivered",
      actorId: rider.user._id as any,
      actorRole: Role.FULFILLMENT,
      confirmationCode: otp.code,
      codCashReceived: true,
    });

    await jobQueue.waitForIdle();
    await waitForPendingExternalNotifications();
    expect(
      await Notification.countDocuments({
        recipientId: buyer.user._id,
        type: NotificationEvent.order_delivered,
        entityId: order._id,
      } as any),
    ).toBe(1);
  });

  it("emits payment_success and payment_failed notifications from payment webhooks", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const cat = await Category.create({ name: "Tech", slug: "tech" });
    const store = await Store.create({
      name: "Tech Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod = await Product.create({
      name: "Mouse",
      slug: "mouse",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "MS-1",
          price: 100,
          stock: 10,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    } as any);

    const makeOnlineOrder = () =>
      Order.create({
        userId: buyer.user._id,
        buyerSnapshot: {
          name: buyer.user.name,
          phone: buyer.user.phoneNumber,
          address: { street: "9 St", city: "Cairo", distanceMark: "Park" },
        },
        stores: [
          {
            storeId: store._id,
            storeNameSnapshot: store.name,
            status: "pending",
            items: [
              {
                productId: prod._id,
                variantId: prod.variants[0]._id,
                productNameSnapshot: prod.name,
                variantSnapshot: "Default",
                quantity: 1,
                unitPrice: 100,
                totalPrice: 100,
                inventoryDeducted: true,
              },
            ],
            subtotal: 100,
          },
        ],
        missingItems: [],
        orderStatus: "waiting_payment",
        payment: { method: "online", status: "pending", processedWebhookEventIds: [] },
        delivery: { status: "none" },
        totals: { itemsTotal: 100, deliveryFee: 35, grandTotal: 135 },
        statusHistory: [],
      } as any);

    const ordFail = await makeOnlineOrder();
    await handlePaymentWebhook({
      eventId: `evt-fail-${crypto.randomBytes(4).toString("hex")}`,
      orderId: String(ordFail._id),
      event: "payment.failed",
      amount: 135,
      currency: "EGP",
    });

    const ordOk = await makeOnlineOrder();
    await handlePaymentWebhook({
      eventId: `evt-ok-${crypto.randomBytes(4).toString("hex")}`,
      orderId: String(ordOk._id),
      event: "payment.succeeded",
      amount: 135,
      currency: "EGP",
    });

    await jobQueue.waitForIdle();
    await waitForPendingExternalNotifications();

    expect(
      await Notification.countDocuments({
        recipientId: buyer.user._id,
        type: NotificationEvent.payment_failed,
        entityId: ordFail._id,
      } as any),
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        recipientId: buyer.user._id,
        type: NotificationEvent.payment_success,
        entityId: ordOk._id,
      } as any),
    ).toBe(1);
  });

  it("enriches OpenAPI 3.1 spec with live Zod schemas, accurate status codes, guestSession, and query params", () => {
    const spec = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../swagger/e-mall.openapi.json"),
        "utf-8",
      ),
    );

    const regBody = spec.paths["/auth/register"].post.requestBody;
    expect(regBody.required).toBe(true);
    expect(regBody.content["application/json"].schema.properties.email).toMatchObject({
      type: "string",
      format: "email",
    });
    expect(regBody.content["application/json"].schema.properties).toHaveProperty("password");

    expect(spec.paths["/categories/{id}"].patch.requestBody.required).toBe(false);
    expect(
      spec.paths["/store/{storeId}/manage/settings"].patch.requestBody.required,
    ).toBe(false);
    expect(
      spec.paths["/auth/send-phone-verification"].post.requestBody.required,
    ).toBe(false);
    expect(
      spec.paths["/payments/webhook"].post.requestBody.content["application/json"]
        .schema.properties.amount.exclusiveMinimum,
    ).toBe(0);

    const serializedSpec = JSON.stringify(spec);
    expect(serializedSpec).not.toContain('"nullable":true');
    expect(serializedSpec).not.toContain('"exclusiveMinimum":true');

    const payPayoutBody =
      spec.paths["/accounting/payouts/{payoutId}/pay"].patch.requestBody;
    expect(payPayoutBody.required).toBe(true);
    expect(payPayoutBody.content["application/json"].schema.required).toContain(
      "transferReference",
    );

    expect(spec.paths["/auth/guest"].post.requestBody).toBeUndefined();
    expect(spec.paths["/auth/send-phone-verification"].post.responses).toHaveProperty("200");
    expect(spec.paths["/auth/guest/merge"].post.responses).toHaveProperty("200");
    expect(spec.paths["/auth/send-phone-verification"].post.responses).not.toHaveProperty("201");
    expect(spec.paths["/auth/guest/merge"].post.responses).not.toHaveProperty("201");

    expect(spec.components.securitySchemes.guestSession).toEqual({
      type: "apiKey",
      in: "header",
      name: "x-guest-session",
    });
    expect(spec.paths["/cart"].get.security).toEqual([
      { bearerAuth: [] },
      { guestSession: [] },
    ]);

    const productQueryNames = (spec.paths["/products"].get.parameters || []).map(
      (p: any) => p.name,
    );
    expect(productQueryNames).toEqual(
      expect.arrayContaining(["search", "sort", "minPrice", "maxPrice", "category", "cursor"]),
    );
    expect(
      spec.paths["/accounting/ledger"].get.responses["200"].content,
    ).toHaveProperty("text/csv");
  });
});
