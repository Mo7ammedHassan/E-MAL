import mongoose from "mongoose";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Order from "../src/apis/order/models/order.model";
import PayoutMethod from "../src/apis/wallet/models/payout-method.model";
import { getOrCreateStoreWallet } from "../src/apis/wallet/services/ledger.service";
import { recordCodOrderDeliveryLiability } from "../src/apis/wallet/services/cod-settlement.service";
import Wallet from "../src/apis/wallet/models/wallet.model";
import { createCoverageTracker } from "./helpers/route-coverage";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const MISSING_ID = new mongoose.Types.ObjectId().toHexString();

describe("API Coverage — Ratings (6), Reports (4), Wallets (1), Accounting (8) = 19 ops", () => {
  const tracker = createCoverageTracker(["Ratings", "Reports", "Wallets", "Accounting"]);

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
    tracker.assertCovered();
  });

  it("covers all Rating and Report routes", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const unverifiedBuyer = await createTestUser({ role: Role.USER });

    const cat = await Category.create({ name: "Books", slug: "books" });
    const store = await Store.create({
      name: "Cairo Books",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod = await Product.create({
      name: "Novel",
      slug: "novel",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "NV-1", price: 120, stock: 5, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);

    const deliveredOrder = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "1 St", city: "Cairo", distanceMark: "Square" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          status: "ready",
          storeFulfillmentStatus: "delivered",
          items: [
            {
              productId: prod._id,
              variantId: prod.variants[0]._id,
              productNameSnapshot: prod.name,
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 120,
              totalPrice: 120,
            },
          ],
          subtotal: 120,
        },
      ],
      missingItems: [],
      orderStatus: "delivered",
      payment: { method: "cod", status: "paid", processedWebhookEventIds: [] },
      delivery: { status: "delivered", deliveredAt: new Date() },
      totals: { itemsTotal: 120, deliveryFee: 35, grandTotal: 155 },
      statusHistory: [],
    } as any);

    // POST /ratings
    tracker.expectStatus(
      "POST /ratings",
      "auth",
      await request(app).post("/ratings").send({}),
      401,
    );
    tracker.expectStatus(
      "POST /ratings",
      "validation",
      await request(app)
        .post("/ratings")
        .set("Authorization", buyer.authHeader)
        .send({ targetType: "store", targetId: "bad-id", rating: 9 }),
      400,
    );
    tracker.expectStatus(
      "POST /ratings",
      "failure",
      await request(app)
        .post("/ratings")
        .set("Authorization", unverifiedBuyer.authHeader)
        .send({ targetType: "store", targetId: String(store._id), rating: 5 }),
      403,
    );
    const rateRes = await request(app)
      .post("/ratings")
      .set("Authorization", buyer.authHeader)
      .send({
        targetType: "product",
        targetId: String(prod._id),
        orderId: String(deliveredOrder._id),
        rating: 5,
        comment: "Great read!",
      });
    tracker.expectStatus("POST /ratings", "success", rateRes, 201);
    const ratingId = String(rateRes.body.data.rating._id);

    // GET /ratings/store/{storeId}
    tracker.expectStatus(
      "GET /ratings/store/{storeId}",
      "validation",
      await request(app).get("/ratings/store/bad-id"),
      400,
    );
    tracker.expectStatus(
      "GET /ratings/store/{storeId}",
      "failure",
      await request(app).get(`/ratings/store/${MISSING_ID}`),
      404,
    );
    tracker.expectStatus(
      "GET /ratings/store/{storeId}",
      "success",
      await request(app).get(`/ratings/store/${store._id}`),
      200,
    );

    // GET /ratings/product/{productId}
    tracker.expectStatus(
      "GET /ratings/product/{productId}",
      "validation",
      await request(app).get("/ratings/product/bad-id"),
      400,
    );
    tracker.expectStatus(
      "GET /ratings/product/{productId}",
      "failure",
      await request(app).get(`/ratings/product/${MISSING_ID}`),
      404,
    );
    tracker.expectStatus(
      "GET /ratings/product/{productId}",
      "success",
      await request(app).get(`/ratings/product/${prod._id}`),
      200,
    );

    // GET /ratings/my
    tracker.expectStatus("GET /ratings/my", "auth", await request(app).get("/ratings/my"), 401);
    tracker.expectStatus(
      "GET /ratings/my",
      "success",
      await request(app).get("/ratings/my").set("Authorization", buyer.authHeader),
      200,
    );

    // PATCH /ratings/{id}
    tracker.expectStatus(
      "PATCH /ratings/{id}",
      "auth",
      await request(app).patch(`/ratings/${ratingId}`).send({ rating: 4 }),
      401,
    );
    tracker.expectStatus(
      "PATCH /ratings/{id}",
      "validation",
      await request(app)
        .patch("/ratings/bad-id")
        .set("Authorization", buyer.authHeader)
        .send({ rating: 4 }),
      400,
    );
    tracker.expectStatus(
      "PATCH /ratings/{id}",
      "failure",
      await request(app)
        .patch(`/ratings/${ratingId}`)
        .set("Authorization", unverifiedBuyer.authHeader)
        .send({ rating: 1 }),
      403,
    );
    tracker.expectStatus(
      "PATCH /ratings/{id}",
      "success",
      await request(app)
        .patch(`/ratings/${ratingId}`)
        .set("Authorization", buyer.authHeader)
        .send({ rating: 4, comment: "Updated" }),
      200,
    );

    // DELETE /ratings/{id}
    tracker.expectStatus(
      "DELETE /ratings/{id}",
      "auth",
      await request(app).delete(`/ratings/${ratingId}`),
      401,
    );
    tracker.expectStatus(
      "DELETE /ratings/{id}",
      "validation",
      await request(app).delete("/ratings/bad-id").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /ratings/{id}",
      "failure",
      await request(app)
        .delete(`/ratings/${ratingId}`)
        .set("Authorization", unverifiedBuyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "DELETE /ratings/{id}",
      "success",
      await request(app)
        .delete(`/ratings/${ratingId}`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // POST /reports
    tracker.expectStatus("POST /reports", "auth", await request(app).post("/reports").send({}), 401);
    tracker.expectStatus(
      "POST /reports",
      "validation",
      await request(app)
        .post("/reports")
        .set("Authorization", buyer.authHeader)
        .send({ targetType: "store", targetId: "bad-id", reason: "invalid" }),
      400,
    );
    tracker.expectStatus(
      "POST /reports",
      "failure",
      await request(app)
        .post("/reports")
        .set("Authorization", owner.authHeader)
        .send({ targetType: "store", targetId: String(store._id), reason: "counterfeit" }),
      400,
    );
    const reportRes = await request(app)
      .post("/reports")
      .set("Authorization", buyer.authHeader)
      .send({
        targetType: "store",
        targetId: String(store._id),
        reason: "counterfeit",
        details: "Please check item authenticity",
      });
    tracker.expectStatus("POST /reports", "success", reportRes, 201);
    const reportId = String(reportRes.body.data._id);

    // GET /reports/my
    tracker.expectStatus("GET /reports/my", "auth", await request(app).get("/reports/my"), 401);
    tracker.expectStatus(
      "GET /reports/my",
      "success",
      await request(app).get("/reports/my").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /reports/admin
    tracker.expectStatus(
      "GET /reports/admin",
      "auth",
      await request(app).get("/reports/admin").set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /reports/admin",
      "failure",
      await request(app)
        .get("/reports/admin?status=not_a_status")
        .set("Authorization", admin.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /reports/admin",
      "success",
      await request(app)
        .get("/reports/admin?status=pending&targetType=store")
        .set("Authorization", admin.authHeader),
      200,
    );

    // PATCH /reports/admin/{id}
    tracker.expectStatus(
      "PATCH /reports/admin/{id}",
      "auth",
      await request(app)
        .patch(`/reports/admin/${reportId}`)
        .set("Authorization", buyer.authHeader)
        .send({ status: "resolved" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /reports/admin/{id}",
      "validation",
      await request(app)
        .patch("/reports/admin/bad-id")
        .set("Authorization", admin.authHeader)
        .send({ status: "resolved" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /reports/admin/{id}",
      "failure",
      await request(app)
        .patch(`/reports/admin/${MISSING_ID}`)
        .set("Authorization", admin.authHeader)
        .send({ status: "resolved" }),
      404,
    );
    tracker.expectStatus(
      "PATCH /reports/admin/{id}",
      "success",
      await request(app)
        .patch(`/reports/admin/${reportId}`)
        .set("Authorization", admin.authHeader)
        .send({ status: "resolved", resolutionNote: "Verified fine" }),
      200,
    );
  });

  it("covers Wallets platform overview and all 8 Accounting endpoints", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const accounting = await createTestUser({ role: Role.ACCOUNTING });
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const rider = await createTestUser({ role: Role.FULFILLMENT });

    const cat = await Category.create({ name: "Watches", slug: "watches" });
    const store = await Store.create({
      name: "Time Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    await getOrCreateStoreWallet(store._id as any);

    // Seed a delivered COD order with unsettled rider liability
    const codOrder = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "15 St", city: "Cairo", distanceMark: "Mall" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          status: "ready",
          storeFulfillmentStatus: "delivered",
          items: [
            {
              productId: new mongoose.Types.ObjectId(),
              variantId: new mongoose.Types.ObjectId(),
              productNameSnapshot: "Watch",
              variantSnapshot: "Default",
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
      totals: { itemsTotal: 500, deliveryFee: 35, grandTotal: 535 },
      statusHistory: [],
    } as any);

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await recordCodOrderDeliveryLiability({
          order: codOrder,
          riderId: rider.user._id as any,
          actorId: String(rider.user._id),
          session,
        });
      });
    } finally {
      await session.endSession();
    }

    // GET /wallets/platform
    tracker.expectStatus(
      "GET /wallets/platform",
      "auth",
      await request(app).get("/wallets/platform").set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /wallets/platform",
      "success",
      await request(app).get("/wallets/platform").set("Authorization", admin.authHeader),
      200,
    );

    // GET /accounting/dashboard
    tracker.expectStatus(
      "GET /accounting/dashboard",
      "auth",
      await request(app).get("/accounting/dashboard").set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /accounting/dashboard",
      "success",
      await request(app)
        .get("/accounting/dashboard")
        .set("Authorization", accounting.authHeader),
      200,
    );

    // GET /accounting/cod/riders
    tracker.expectStatus(
      "GET /accounting/cod/riders",
      "auth",
      await request(app).get("/accounting/cod/riders").set("Authorization", owner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /accounting/cod/riders",
      "success",
      await request(app)
        .get("/accounting/cod/riders")
        .set("Authorization", accounting.authHeader),
      200,
    );

    // POST /accounting/cod/settle
    tracker.expectStatus(
      "POST /accounting/cod/settle",
      "auth",
      await request(app)
        .post("/accounting/cod/settle")
        .set("Authorization", rider.authHeader)
        .send({ riderId: String(rider.user._id) }),
      403,
    );
    tracker.expectStatus(
      "POST /accounting/cod/settle",
      "validation",
      await request(app)
        .post("/accounting/cod/settle")
        .set("Authorization", accounting.authHeader)
        .send({ riderId: "bad-id" }),
      400,
    );
    tracker.expectStatus(
      "POST /accounting/cod/settle",
      "failure",
      await request(app)
        .post("/accounting/cod/settle")
        .set("Authorization", accounting.authHeader)
        .send({ riderId: MISSING_ID }),
      404,
    );
    tracker.expectStatus(
      "POST /accounting/cod/settle",
      "success",
      await request(app)
        .post("/accounting/cod/settle")
        .set("Authorization", accounting.authHeader)
        .send({ riderId: String(rider.user._id), orderIds: [String(codOrder._id)] }),
      200,
    );

    // GET /accounting/ledger (JSON + CSV + invalid walletId)
    tracker.expectStatus(
      "GET /accounting/ledger",
      "auth",
      await request(app).get("/accounting/ledger").set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /accounting/ledger",
      "failure",
      await request(app)
        .get("/accounting/ledger?walletId=bad-id")
        .set("Authorization", accounting.authHeader),
      400,
    );
    const ledgerCsv = await request(app)
      .get("/accounting/ledger?format=csv")
      .set("Authorization", accounting.authHeader);
    tracker.expectStatus("GET /accounting/ledger", "success", ledgerCsv, 200);
    expect(String(ledgerCsv.headers["content-type"])).toContain("text/csv");

    // Seed payout method + ensure store wallet has enough available balance
    const pm = await PayoutMethod.create({
      storeId: store._id,
      type: "VODAFONE",
      accountName: "Time Store",
      accountReference: "01012345678",
      maskedReference: "*******5678",
      isActive: true,
      isDefault: true,
    } as any);
    const sw: any = await Wallet.findOne({ storeId: store._id }).lean();
    expect(sw.availableBalance).toBeGreaterThan(20000);

    const p1Res = await request(app)
      .post(`/store/${store._id}/manage/payouts`)
      .set("Authorization", owner.authHeader)
      .send({ payoutMethodId: String(pm._id), amount: 100 });
    expect(p1Res.status).toBe(201);
    const p1Id = String(p1Res.body.data.payout._id);

    const p2Res = await request(app)
      .post(`/store/${store._id}/manage/payouts`)
      .set("Authorization", owner.authHeader)
      .send({ payoutMethodId: String(pm._id), amount: 100 });
    expect(p2Res.status).toBe(201);
    const p2Id = String(p2Res.body.data.payout._id);

    // GET /accounting/payouts
    tracker.expectStatus(
      "GET /accounting/payouts",
      "auth",
      await request(app).get("/accounting/payouts").set("Authorization", owner.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /accounting/payouts",
      "failure",
      await request(app)
        .get("/accounting/payouts?status=bogus")
        .set("Authorization", accounting.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /accounting/payouts",
      "success",
      await request(app)
        .get("/accounting/payouts?status=pending")
        .set("Authorization", accounting.authHeader),
      200,
    );

    // PATCH /accounting/payouts/{payoutId}/reject
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/reject",
      "auth",
      await request(app)
        .patch(`/accounting/payouts/${p2Id}/reject`)
        .set("Authorization", owner.authHeader)
        .send({ rejectionReason: "No" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/reject",
      "validation",
      await request(app)
        .patch(`/accounting/payouts/${p2Id}/reject`)
        .set("Authorization", accounting.authHeader)
        .send({}),
      400,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/reject",
      "failure",
      await request(app)
        .patch(`/accounting/payouts/${MISSING_ID}/reject`)
        .set("Authorization", accounting.authHeader)
        .send({ rejectionReason: "Invalid account" }),
      404,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/reject",
      "success",
      await request(app)
        .patch(`/accounting/payouts/${p2Id}/reject`)
        .set("Authorization", accounting.authHeader)
        .send({ rejectionReason: "Wrong wallet name" }),
      200,
    );

    // PATCH /accounting/payouts/{payoutId}/approve
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/approve",
      "auth",
      await request(app)
        .patch(`/accounting/payouts/${p1Id}/approve`)
        .set("Authorization", owner.authHeader),
      403,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/approve",
      "validation",
      await request(app)
        .patch("/accounting/payouts/bad-id/approve")
        .set("Authorization", accounting.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/approve",
      "failure",
      await request(app)
        .patch(`/accounting/payouts/${p2Id}/approve`)
        .set("Authorization", accounting.authHeader),
      409,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/approve",
      "success",
      await request(app)
        .patch(`/accounting/payouts/${p1Id}/approve`)
        .set("Authorization", accounting.authHeader),
      200,
    );

    // PATCH /accounting/payouts/{payoutId}/pay
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/pay",
      "auth",
      await request(app)
        .patch(`/accounting/payouts/${p1Id}/pay`)
        .set("Authorization", owner.authHeader)
        .send({ transferReference: "TRX-123" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/pay",
      "validation",
      await request(app)
        .patch(`/accounting/payouts/${p1Id}/pay`)
        .set("Authorization", accounting.authHeader)
        .send({}),
      400,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/pay",
      "failure",
      await request(app)
        .patch(`/accounting/payouts/${p2Id}/pay`)
        .set("Authorization", accounting.authHeader)
        .send({ transferReference: "TRX-NO" }),
      409,
    );
    tracker.expectStatus(
      "PATCH /accounting/payouts/{payoutId}/pay",
      "success",
      await request(app)
        .patch(`/accounting/payouts/${p1Id}/pay`)
        .set("Authorization", accounting.authHeader)
        .send({ transferReference: "TRX-987654" }),
      200,
    );
  });
});
