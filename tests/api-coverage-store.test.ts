import mongoose from "mongoose";
import { afterAll, beforeEach, describe, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import Order from "../src/apis/order/models/order.model";
import { getOrCreateStoreWallet } from "../src/apis/wallet/services/ledger.service";
import { recordCodOrderDeliveryLiability } from "../src/apis/wallet/services/cod-settlement.service";
import { settleRiderCodCash } from "../src/apis/wallet/services/cod-settlement.service";
import { createCoverageTracker } from "./helpers/route-coverage";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const MISSING_ID = new mongoose.Types.ObjectId().toHexString();

describe("API Coverage — Store (29 ops)", () => {
  const tracker = createCoverageTracker(["Store"]);

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
    tracker.assertCovered();
  });

  it("covers all public, admin, owner, product, order, wallet, and payout Store routes", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const owner = await createTestUser({ role: Role.OWNER });
    const otherOwner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const rider = await createTestUser({ role: Role.FULFILLMENT });
    const newOwnerCandidate = await createTestUser({ role: Role.USER });

    const cat = await Category.create({ name: "Apparel", slug: "apparel" });

    // POST /store
    tracker.expectStatus("POST /store", "auth", await request(app).post("/store").send({}), 401);
    tracker.expectStatus(
      "POST /store",
      "auth",
      await request(app)
        .post("/store")
        .set("Authorization", owner.authHeader)
        .send({ name: "No", email: newOwnerCandidate.user.email, categoryId: String(cat._id) }),
      403,
    );
    tracker.expectStatus(
      "POST /store",
      "validation",
      await request(app)
        .post("/store")
        .set("Authorization", admin.authHeader)
        .send({ name: "", email: "bad" }),
      400,
    );
    const createdStoreRes = await request(app)
      .post("/store")
      .set("Authorization", admin.authHeader)
      .send({
        name: "Nile Apparel",
        email: owner.user.email,
        categoryId: String(cat._id),
        floor: "2",
        openingTime: "09:00",
        closingTime: "22:00",
      });
    tracker.expectStatus("POST /store", "success", createdStoreRes, 201);
    const storeId = String(createdStoreRes.body.data.store.storeId);

    tracker.expectStatus(
      "POST /store",
      "failure",
      await request(app)
        .post("/store")
        .set("Authorization", admin.authHeader)
        .send({
          name: "Nile Apparel",
          email: newOwnerCandidate.user.email,
          categoryId: String(cat._id),
        }),
      400,
    );

    const otherStore = await Store.create({
      name: "Other Store",
      ownerId: otherOwner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    await getOrCreateStoreWallet(otherStore._id as any);

    // Newly created store starts inactive — public GET /store/{storeId} must return 404 until activated.
    tracker.expectStatus(
      "GET /store/{storeId}",
      "failure",
      await request(app).get(`/store/${storeId}`),
      404,
    );
    // Activate store as admin so public store/product routes return 200.
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/settings",
      "success",
      await request(app)
        .patch(`/store/${storeId}/manage/settings`)
        .set("Authorization", admin.authHeader)
        .send({ isActive: true }),
      200,
    );

    // Public Store GETs
    tracker.expectStatus("GET /store", "success", await request(app).get("/store?floor=2"), 200);
    tracker.expectStatus("GET /store", "validation", await request(app).get("/store?limit=999"), 400);

    tracker.expectStatus(
      "GET /store/category/{categoryId}",
      "validation",
      await request(app).get("/store/category/bad-id"),
      400,
    );
    tracker.expectStatus(
      "GET /store/category/{categoryId}",
      "failure",
      await request(app).get(`/store/category/${MISSING_ID}`),
      404,
    );
    tracker.expectStatus(
      "GET /store/category/{categoryId}",
      "success",
      await request(app).get(`/store/category/${cat._id}`),
      200,
    );

    tracker.expectStatus(
      "GET /store/{storeId}",
      "validation",
      await request(app).get("/store/bad-id"),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}",
      "success",
      await request(app).get(`/store/${storeId}`),
      200,
    );

    // Admin & Owner static routes
    tracker.expectStatus(
      "GET /store/admin",
      "auth",
      await request(app).get("/store/admin").set("Authorization", owner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/admin",
      "success",
      await request(app).get("/store/admin?active=true").set("Authorization", admin.authHeader),
      200,
    );

    tracker.expectStatus(
      "GET /store/my-store",
      "auth",
      await request(app).get("/store/my-store").set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/my-store",
      "success",
      await request(app).get("/store/my-store").set("Authorization", owner.authHeader),
      200,
    );

    // PATCH /store/{storeId}/manage/settings
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/settings",
      "auth",
      await request(app)
        .patch(`/store/${storeId}/manage/settings`)
        .set("Authorization", otherOwner.authHeader)
        .send({ floor: "3" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/settings",
      "validation",
      await request(app)
        .patch("/store/bad-id/manage/settings")
        .set("Authorization", owner.authHeader)
        .send({ floor: "3" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/settings",
      "success",
      await request(app)
        .patch(`/store/${storeId}/manage/settings`)
        .set("Authorization", owner.authHeader)
        .send({ floor: "3" }),
      200,
    );

    // GET /store/{storeId}/manage/dashboard
    tracker.expectStatus(
      "GET /store/{storeId}/manage/dashboard",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/dashboard`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/dashboard",
      "validation",
      await request(app)
        .get("/store/bad-id/manage/dashboard")
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/dashboard",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/dashboard`)
        .set("Authorization", owner.authHeader),
      200,
    );

    // Products CRUD (manage)
    tracker.expectStatus(
      "POST /store/{storeId}/manage/products",
      "auth",
      await request(app)
        .post(`/store/${storeId}/manage/products`)
        .set("Authorization", otherOwner.authHeader)
        .send({
          name: "Forbidden Jacket",
          categoryId: String(cat._id),
          variants: [{ sku: "JKT-FORB", price: 100, stock: 1, trackInventory: true, isDefault: true }],
        }),
      403,
    );
    tracker.expectStatus(
      "POST /store/{storeId}/manage/products",
      "validation",
      await request(app)
        .post(`/store/${storeId}/manage/products`)
        .set("Authorization", owner.authHeader)
        .send({ name: "", variants: [] }),
      400,
    );
    const prodRes = await request(app)
      .post(`/store/${storeId}/manage/products`)
      .set("Authorization", owner.authHeader)
      .send({
        name: "Cotton Jacket",
        categoryId: String(cat._id),
        variants: [{ sku: "JKT-1", price: 450, stock: 12, trackInventory: true, isDefault: true }],
      });
    tracker.expectStatus("POST /store/{storeId}/manage/products", "success", prodRes, 201);
    const productId = String(prodRes.body.data.product._id);
    const variantId = prodRes.body.data.product.variants[0]._id;

    // Public Store products
    tracker.expectStatus(
      "GET /store/{storeId}/products",
      "validation",
      await request(app).get("/store/bad-id/products"),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/products",
      "failure",
      await request(app).get(`/store/${MISSING_ID}/products`),
      404,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/products",
      "success",
      await request(app).get(`/store/${storeId}/products?search=Jacket`),
      200,
    );

    tracker.expectStatus(
      "GET /store/{storeId}/products/{productId}",
      "validation",
      await request(app).get(`/store/${storeId}/products/bad-id`),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/products/{productId}",
      "failure",
      await request(app).get(`/store/${storeId}/products/${MISSING_ID}`),
      404,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/products/{productId}",
      "success",
      await request(app).get(`/store/${storeId}/products/${productId}`),
      200,
    );

    // Manage Products GET list / GET one / PATCH / DELETE
    tracker.expectStatus(
      "GET /store/{storeId}/manage/products",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/products`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/products",
      "validation",
      await request(app)
        .get("/store/bad-id/manage/products")
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/products",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/products?search=Jacket&isActive=true`)
        .set("Authorization", owner.authHeader),
      200,
    );

    tracker.expectStatus(
      "GET /store/{storeId}/manage/products/{productId}",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/products/{productId}",
      "validation",
      await request(app)
        .get(`/store/${storeId}/manage/products/bad-id`)
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/products/{productId}",
      "failure",
      await request(app)
        .get(`/store/${storeId}/manage/products/${MISSING_ID}`)
        .set("Authorization", owner.authHeader),
      404,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/products/{productId}",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", owner.authHeader),
      200,
    );

    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/products/{productId}",
      "auth",
      await request(app)
        .patch(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", otherOwner.authHeader)
        .send({ name: "Hack" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/products/{productId}",
      "validation",
      await request(app)
        .patch(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", owner.authHeader)
        .send({ name: "" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/products/{productId}",
      "failure",
      await request(app)
        .patch(`/store/${storeId}/manage/products/${MISSING_ID}`)
        .set("Authorization", owner.authHeader)
        .send({ name: "Missing" }),
      404,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/products/{productId}",
      "success",
      await request(app)
        .patch(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", owner.authHeader)
        .send({ name: "Cotton Jacket Pro" }),
      200,
    );

    // Orders Workspace
    const ord = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "1 St", city: "Cairo", distanceMark: "Square" },
      },
      stores: [
        {
          storeId,
          storeNameSnapshot: "Nile Apparel",
          status: "pending",
          items: [
            {
              productId,
              variantId,
              productNameSnapshot: "Cotton Jacket Pro",
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 450,
              totalPrice: 450,
            },
          ],
          subtotal: 450,
        },
      ],
      missingItems: [],
      orderStatus: "waiting_store_acceptance",
      payment: { method: "cod", status: "pending", processedWebhookEventIds: [] },
      delivery: { status: "none" },
      totals: { itemsTotal: 450, deliveryFee: 35, grandTotal: 485 },
      statusHistory: [],
    } as any);

    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/orders`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders",
      "validation",
      await request(app)
        .get("/store/bad-id/manage/orders")
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/orders?view=new`)
        .set("Authorization", owner.authHeader),
      200,
    );

    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/counts",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/orders/counts`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/counts",
      "validation",
      await request(app)
        .get("/store/bad-id/manage/orders/counts")
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/counts",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/orders/counts`)
        .set("Authorization", owner.authHeader),
      200,
    );

    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/{orderId}",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/orders/${ord._id}`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/{orderId}",
      "validation",
      await request(app)
        .get(`/store/${storeId}/manage/orders/bad-id`)
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/{orderId}",
      "failure",
      await request(app)
        .get(`/store/${storeId}/manage/orders/${MISSING_ID}`)
        .set("Authorization", owner.authHeader),
      404,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/orders/{orderId}",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/orders/${ord._id}`)
        .set("Authorization", owner.authHeader),
      200,
    );

    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/orders/{orderId}",
      "auth",
      await request(app)
        .patch(`/store/${storeId}/manage/orders/${ord._id}`)
        .set("Authorization", otherOwner.authHeader)
        .send({ status: "preparing" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/orders/{orderId}",
      "validation",
      await request(app)
        .patch(`/store/${storeId}/manage/orders/${ord._id}`)
        .set("Authorization", owner.authHeader)
        .send({}),
      400,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/orders/{orderId}",
      "failure",
      await request(app)
        .patch(`/store/${storeId}/manage/orders/${MISSING_ID}`)
        .set("Authorization", owner.authHeader)
        .send({ status: "preparing" }),
      404,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/orders/{orderId}",
      "success",
      await request(app)
        .patch(`/store/${storeId}/manage/orders/${ord._id}`)
        .set("Authorization", owner.authHeader)
        .send({ status: "preparing" }),
      200,
    );

    // Fund store wallet via delivered & settled COD order for wallet/payout endpoints
    const settledCodOrd = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "2 St", city: "Cairo", distanceMark: "Square" },
      },
      stores: [
        {
          storeId,
          storeNameSnapshot: "Nile Apparel",
          status: "ready",
          storeFulfillmentStatus: "delivered",
          items: [
            {
              productId,
              variantId,
              productNameSnapshot: "Cotton Jacket Pro",
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 450,
              totalPrice: 450,
            },
          ],
          subtotal: 450,
        },
      ],
      missingItems: [],
      orderStatus: "delivered",
      payment: {
        method: "cod",
        status: "paid",
        paidAt: new Date(),
        codSettlementStatus: "unsettled",
        processedWebhookEventIds: [],
      },
      delivery: {
        status: "delivered",
        riderId: rider.user._id,
        codCashConfirmed: true,
        deliveredAt: new Date(),
      },
      totals: { itemsTotal: 450, deliveryFee: 35, grandTotal: 485 },
      statusHistory: [],
    } as any);

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await recordCodOrderDeliveryLiability({
          order: settledCodOrd,
          riderId: rider.user._id as any,
          actorId: String(rider.user._id),
          session,
        });
      });
    } finally {
      await session.endSession();
    }
    await settleRiderCodCash({
      riderId: String(rider.user._id),
      actorId: String(admin.user._id),
      orderIds: [String(settledCodOrd._id)],
    });

    // Wallet & Splits
    for (const [key, suffix] of [
      ["GET /store/{storeId}/manage/wallet", "wallet"],
      ["GET /store/{storeId}/manage/wallet/transactions", "wallet/transactions"],
      ["GET /store/{storeId}/manage/wallet/splits", "wallet/splits"],
    ] as const) {
      tracker.expectStatus(
        key,
        "auth",
        await request(app)
          .get(`/store/${storeId}/manage/${suffix}`)
          .set("Authorization", otherOwner.authHeader),
        403,
      );
      tracker.expectStatus(
        key,
        "validation",
        await request(app)
          .get(`/store/bad-id/manage/${suffix}`)
          .set("Authorization", owner.authHeader),
        400,
      );
      tracker.expectStatus(
        key,
        "success",
        await request(app)
          .get(`/store/${storeId}/manage/${suffix}`)
          .set("Authorization", owner.authHeader),
        200,
      );
    }

    // Payout Methods CRUD
    tracker.expectStatus(
      "POST /store/{storeId}/manage/payout-methods",
      "auth",
      await request(app)
        .post(`/store/${storeId}/manage/payout-methods`)
        .set("Authorization", otherOwner.authHeader)
        .send({
          type: "VODAFONE",
          accountName: "Forbidden",
          accountReference: "01011223344",
        }),
      403,
    );
    tracker.expectStatus(
      "POST /store/{storeId}/manage/payout-methods",
      "validation",
      await request(app)
        .post(`/store/${storeId}/manage/payout-methods`)
        .set("Authorization", owner.authHeader)
        .send({ type: "VODAFONE", accountName: "A", accountReference: "bad" }),
      400,
    );
    const pmRes = await request(app)
      .post(`/store/${storeId}/manage/payout-methods`)
      .set("Authorization", owner.authHeader)
      .send({
        type: "VODAFONE",
        accountName: "Nile Apparel",
        accountReference: "01099887766",
      });
    tracker.expectStatus("POST /store/{storeId}/manage/payout-methods", "success", pmRes, 201);
    const methodId = String(pmRes.body.data.payoutMethod._id);

    tracker.expectStatus(
      "GET /store/{storeId}/manage/payout-methods",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/payout-methods`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/payout-methods",
      "validation",
      await request(app)
        .get("/store/bad-id/manage/payout-methods")
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/payout-methods",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/payout-methods`)
        .set("Authorization", owner.authHeader),
      200,
    );

    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/payout-methods/{methodId}",
      "auth",
      await request(app)
        .patch(`/store/${storeId}/manage/payout-methods/${methodId}`)
        .set("Authorization", otherOwner.authHeader)
        .send({ accountName: "Hack" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/payout-methods/{methodId}",
      "validation",
      await request(app)
        .patch(`/store/${storeId}/manage/payout-methods/${methodId}`)
        .set("Authorization", owner.authHeader)
        .send({}),
      400,
    );
    tracker.expectStatus(
      "PATCH /store/{storeId}/manage/payout-methods/{methodId}",
      "success",
      await request(app)
        .patch(`/store/${storeId}/manage/payout-methods/${methodId}`)
        .set("Authorization", owner.authHeader)
        .send({ accountName: "Nile Apparel Main" }),
      200,
    );

    // Store Payouts
    tracker.expectStatus(
      "POST /store/{storeId}/manage/payouts",
      "auth",
      await request(app)
        .post(`/store/${storeId}/manage/payouts`)
        .set("Authorization", otherOwner.authHeader)
        .send({ payoutMethodId: methodId, amount: 50 }),
      403,
    );
    tracker.expectStatus(
      "POST /store/{storeId}/manage/payouts",
      "validation",
      await request(app)
        .post(`/store/${storeId}/manage/payouts`)
        .set("Authorization", owner.authHeader)
        .send({ payoutMethodId: "bad-id", amount: 0 }),
      400,
    );
    tracker.expectStatus(
      "POST /store/{storeId}/manage/payouts",
      "success",
      await request(app)
        .post(`/store/${storeId}/manage/payouts`)
        .set("Authorization", owner.authHeader)
        .send({ payoutMethodId: methodId, amount: 100 }),
      201,
    );

    tracker.expectStatus(
      "GET /store/{storeId}/manage/payouts",
      "auth",
      await request(app)
        .get(`/store/${storeId}/manage/payouts`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/payouts",
      "validation",
      await request(app)
        .get("/store/bad-id/manage/payouts")
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /store/{storeId}/manage/payouts",
      "success",
      await request(app)
        .get(`/store/${storeId}/manage/payouts`)
        .set("Authorization", owner.authHeader),
      200,
    );

    // DELETE payout method
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/payout-methods/{methodId}",
      "auth",
      await request(app)
        .delete(`/store/${storeId}/manage/payout-methods/${methodId}`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/payout-methods/{methodId}",
      "validation",
      await request(app)
        .delete(`/store/${storeId}/manage/payout-methods/bad-id`)
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/payout-methods/{methodId}",
      "success",
      await request(app)
        .delete(`/store/${storeId}/manage/payout-methods/${methodId}`)
        .set("Authorization", owner.authHeader),
      200,
    );

    // DELETE product
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/products/{productId}",
      "auth",
      await request(app)
        .delete(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", otherOwner.authHeader),
      403,
    );
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/products/{productId}",
      "validation",
      await request(app)
        .delete(`/store/${storeId}/manage/products/bad-id`)
        .set("Authorization", owner.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/products/{productId}",
      "failure",
      await request(app)
        .delete(`/store/${storeId}/manage/products/${MISSING_ID}`)
        .set("Authorization", owner.authHeader),
      404,
    );
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/products/{productId}",
      "success",
      await request(app)
        .delete(`/store/${storeId}/manage/products/${productId}`)
        .set("Authorization", owner.authHeader),
      200,
    );

    // DELETE store
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/delete",
      "auth",
      await request(app)
        .delete(`/store/${storeId}/manage/delete`)
        .set("Authorization", owner.authHeader),
      403,
    );
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/delete",
      "validation",
      await request(app)
        .delete("/store/bad-id/manage/delete")
        .set("Authorization", admin.authHeader),
      400,
    );
    // Store with pending payout / wallet balance cannot be deleted (409).
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/delete",
      "failure",
      await request(app)
        .delete(`/store/${storeId}/manage/delete`)
        .set("Authorization", admin.authHeader),
      409,
    );
    // Clean empty store can be deleted (200).
    tracker.expectStatus(
      "DELETE /store/{storeId}/manage/delete",
      "success",
      await request(app)
        .delete(`/store/${otherStore._id}/manage/delete`)
        .set("Authorization", admin.authHeader),
      200,
    );
  });
});
