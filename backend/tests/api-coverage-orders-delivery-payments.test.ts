import crypto from "crypto";
import mongoose from "mongoose";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import environment from "../src/config/environment";
import { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Order from "../src/apis/order/models/order.model";
import { createCoverageTracker } from "./helpers/route-coverage";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const MISSING_ID = new mongoose.Types.ObjectId().toHexString();

const signWebhook = (body: object) => {
  const raw = JSON.stringify(body);
  const sig = crypto
    .createHmac("sha256", environment.PAYMENT_WEBHOOK_SECRET!)
    .update(raw)
    .digest("hex");
  return { raw, sig };
};

describe("API Coverage — Orders (8), Delivery (7), Payments (2) = 17 ops", () => {
  const tracker = createCoverageTracker(["Orders", "Delivery", "Payments"]);

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
    tracker.assertCovered();
  });

  it("covers all Orders, Delivery, and Payments routes end-to-end", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const accounting = await createTestUser({ role: Role.ACCOUNTING });
    const ownerA = await createTestUser({ role: Role.OWNER });
    const ownerB = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const otherBuyer = await createTestUser({ role: Role.USER });
    const rider1 = await createTestUser({ role: Role.FULFILLMENT });
    const rider2 = await createTestUser({ role: Role.FULFILLMENT });

    const cat = await Category.create({ name: "Electronics", slug: "electronics" });
    const storeA = await Store.create({
      name: "Store A",
      ownerId: ownerA.user._id,
      categoryId: cat._id,
      isActive: true,
      floor: "1",
    } as any);
    const storeB = await Store.create({
      name: "Store B",
      ownerId: ownerB.user._id,
      categoryId: cat._id,
      isActive: true,
      floor: "2",
    } as any);
    const prodA = await Product.create({
      name: "Phone A",
      slug: "phone-a",
      categoryId: cat._id,
      storeId: storeA._id,
      isActive: true,
      variants: [
        { sku: "PA-1", price: 200, stock: 20, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);
    const prodB = await Product.create({
      name: "Case B",
      slug: "case-b",
      categoryId: cat._id,
      storeId: storeB._id,
      isActive: true,
      variants: [
        { sku: "CB-1", price: 100, stock: 20, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);
    const addr = await Address.create({
      userId: buyer.user._id,
      phone: buyer.user.phoneNumber,
      street: "5 Pyramids Rd",
      city: "Giza",
      distanceMark: "Station",
      isDefault: true,
    } as any);

    // Populate buyer cart with both stores for multi-store quote + partial accept flow
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodA.variants[0]._id), quantity: 1 });
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodB.variants[0]._id), quantity: 1 });

    // GET /orders/quote
    tracker.expectStatus("GET /orders/quote", "auth", await request(app).get("/orders/quote"), 401);
    tracker.expectStatus(
      "GET /orders/quote",
      "failure",
      await request(app).get("/orders/quote?addressId=bad-id").set("Authorization", buyer.authHeader),
      400,
    );
    const quoteRes = await request(app)
      .get(`/orders/quote?addressId=${addr._id}`)
      .set("Authorization", buyer.authHeader);
    tracker.expectStatus("GET /orders/quote", "success", quoteRes, 200);
    const multiTotal = Number(quoteRes.body.data.totals.grandTotal);

    // POST /orders
    tracker.expectStatus("POST /orders", "auth", await request(app).post("/orders").send({}), 401);
    tracker.expectStatus(
      "POST /orders",
      "validation",
      await request(app)
        .post("/orders")
        .set("Authorization", buyer.authHeader)
        .send({ addressId: "bad-id", paymentMethod: "crypto" }),
      400,
    );
    const ordOnlineRes = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "online" });
    tracker.expectStatus("POST /orders", "success", ordOnlineRes, 201);
    const ordOnlineId = String(ordOnlineRes.body.data.order._id);

    // Empty cart fails on checkout
    tracker.expectStatus(
      "POST /orders",
      "failure",
      await request(app)
        .post("/orders")
        .set("Authorization", buyer.authHeader)
        .send({ addressId: String(addr._id), paymentMethod: "cod" }),
      400,
    );

    // GET /orders
    tracker.expectStatus("GET /orders", "auth", await request(app).get("/orders"), 401);
    tracker.expectStatus(
      "GET /orders",
      "failure",
      await request(app).get("/orders?cursor=bad!!!").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /orders",
      "success",
      await request(app).get("/orders").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /orders/{orderId}
    tracker.expectStatus(
      "GET /orders/{orderId}",
      "auth",
      await request(app).get(`/orders/${ordOnlineId}`),
      401,
    );
    tracker.expectStatus(
      "GET /orders/{orderId}",
      "validation",
      await request(app).get("/orders/bad-id").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /orders/{orderId}",
      "failure",
      await request(app).get(`/orders/${ordOnlineId}`).set("Authorization", otherBuyer.authHeader),
      404,
    );
    tracker.expectStatus(
      "GET /orders/{orderId}",
      "success",
      await request(app).get(`/orders/${ordOnlineId}`).set("Authorization", buyer.authHeader),
      200,
    );

    // Store A accepts (ready) and Store B rejects -> waiting_customer_decision
    expect(
      (
        await request(app)
          .patch(`/store/${storeA._id}/manage/orders/${ordOnlineId}`)
          .set("Authorization", ownerA.authHeader)
          .send({ status: "ready" })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`/store/${storeB._id}/manage/orders/${ordOnlineId}`)
          .set("Authorization", ownerB.authHeader)
          .send({ status: "rejected", rejectionReason: "Out of stock" })
      ).status,
    ).toBe(200);

    // PATCH /orders/{orderId}/accept-partial
    tracker.expectStatus(
      "PATCH /orders/{orderId}/accept-partial",
      "auth",
      await request(app).patch(`/orders/${ordOnlineId}/accept-partial`),
      401,
    );
    tracker.expectStatus(
      "PATCH /orders/{orderId}/accept-partial",
      "validation",
      await request(app)
        .patch("/orders/bad-id/accept-partial")
        .set("Authorization", buyer.authHeader),
      400,
    );
    const acceptRes = await request(app)
      .patch(`/orders/${ordOnlineId}/accept-partial`)
      .set("Authorization", buyer.authHeader);
    tracker.expectStatus("PATCH /orders/{orderId}/accept-partial", "success", acceptRes, 200);
    const finalOnlineTotal = Number(acceptRes.body.data.order.totals.grandTotal);
    expect(finalOnlineTotal).toBeLessThan(multiTotal);

    // Calling accept-partial again fails with 409
    tracker.expectStatus(
      "PATCH /orders/{orderId}/accept-partial",
      "failure",
      await request(app)
        .patch(`/orders/${ordOnlineId}/accept-partial`)
        .set("Authorization", buyer.authHeader),
      409,
    );

    // POST /orders/{orderId}/pay
    tracker.expectStatus(
      "POST /orders/{orderId}/pay",
      "auth",
      await request(app).post(`/orders/${ordOnlineId}/pay`),
      401,
    );
    tracker.expectStatus(
      "POST /orders/{orderId}/pay",
      "validation",
      await request(app).post("/orders/bad-id/pay").set("Authorization", buyer.authHeader),
      400,
    );
    const payRes = await request(app)
      .post(`/orders/${ordOnlineId}/pay`)
      .set("Authorization", buyer.authHeader);
    tracker.expectStatus("POST /orders/{orderId}/pay", "success", payRes, 200);
    const providerOrderId = String(payRes.body.data.payment.providerOrderId);

    // POST /payments/webhook
    const badWhBody = { eventId: "e-bad", orderId: ordOnlineId, event: "payment.succeeded", amount: 1, currency: "EGP" };
    tracker.expectStatus(
      "POST /payments/webhook",
      "auth",
      await request(app)
        .post("/payments/webhook")
        .set("Content-Type", "application/json")
        .set("x-webhook-signature", "deadbeef")
        .send(JSON.stringify(badWhBody)),
      401,
    );
    const signedBadPayload = signWebhook({ eventId: "e-invalid" });
    tracker.expectStatus(
      "POST /payments/webhook",
      "validation",
      await request(app)
        .post("/payments/webhook")
        .set("Content-Type", "application/json")
        .set("x-webhook-signature", signedBadPayload.sig)
        .send(signedBadPayload.raw),
      400,
    );
    const signedMismatch = signWebhook({
      eventId: "e-mismatch",
      orderId: ordOnlineId,
      providerOrderId,
      event: "payment.succeeded",
      amount: 1,
      currency: "EGP",
    });
    tracker.expectStatus(
      "POST /payments/webhook",
      "failure",
      await request(app)
        .post("/payments/webhook")
        .set("Content-Type", "application/json")
        .set("x-webhook-signature", signedMismatch.sig)
        .send(signedMismatch.raw),
      400,
    );
    const signedOk = signWebhook({
      eventId: "e-success-1",
      orderId: ordOnlineId,
      providerOrderId,
      event: "payment.succeeded",
      amount: finalOnlineTotal,
      currency: "EGP",
    });
    tracker.expectStatus(
      "POST /payments/webhook",
      "success",
      await request(app)
        .post("/payments/webhook")
        .set("Content-Type", "application/json")
        .set("x-webhook-signature", signedOk.sig)
        .send(signedOk.raw),
      200,
    );

    // Paying again fails with 409
    tracker.expectStatus(
      "POST /orders/{orderId}/pay",
      "failure",
      await request(app).post(`/orders/${ordOnlineId}/pay`).set("Authorization", buyer.authHeader),
      409,
    );

    // Cancel + Refund flow on paid online order
    // PATCH /orders/{orderId}/cancel
    tracker.expectStatus(
      "PATCH /orders/{orderId}/cancel",
      "auth",
      await request(app).patch(`/orders/${ordOnlineId}/cancel`),
      401,
    );
    tracker.expectStatus(
      "PATCH /orders/{orderId}/cancel",
      "validation",
      await request(app).patch("/orders/bad-id/cancel").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /orders/{orderId}/cancel",
      "success",
      await request(app)
        .patch(`/orders/${ordOnlineId}/cancel`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // POST /payments/{orderId}/refund
    tracker.expectStatus(
      "POST /payments/{orderId}/refund",
      "auth",
      await request(app)
        .post(`/payments/${ordOnlineId}/refund`)
        .set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "POST /payments/{orderId}/refund",
      "validation",
      await request(app)
        .post("/payments/bad-id/refund")
        .set("Authorization", accounting.authHeader),
      400,
    );
    tracker.expectStatus(
      "POST /payments/{orderId}/refund",
      "failure",
      await request(app)
        .post(`/payments/${MISSING_ID}/refund`)
        .set("Authorization", accounting.authHeader),
      404,
    );
    tracker.expectStatus(
      "POST /payments/{orderId}/refund",
      "success",
      await request(app)
        .post(`/payments/${ordOnlineId}/refund`)
        .set("Authorization", accounting.authHeader)
        .send({ reason: "Customer cancelled" }),
      200,
    );

    // Now test full COD delivery workflow (assign -> reassign -> collect -> pickup -> start -> regen OTP -> deliver)
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodA.variants[0]._id), quantity: 1 });
    const codRes = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" });
    const codOrderId = String(codRes.body.data.order._id);
    expect(
      (
        await request(app)
          .patch(`/store/${storeA._id}/manage/orders/${codOrderId}`)
          .set("Authorization", ownerA.authHeader)
          .send({ status: "ready" })
      ).status,
    ).toBe(200);

    // GET /delivery/orders
    tracker.expectStatus(
      "GET /delivery/orders",
      "auth",
      await request(app).get("/delivery/orders").set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /delivery/orders",
      "validation",
      await request(app)
        .get("/delivery/orders?page=abc")
        .set("Authorization", rider1.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /delivery/orders",
      "success",
      await request(app).get("/delivery/orders").set("Authorization", rider1.authHeader),
      200,
    );

    // PATCH /delivery/orders/{orderId}/assign
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/assign",
      "auth",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/assign`)
        .set("Authorization", buyer.authHeader),
      403,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/assign",
      "validation",
      await request(app)
        .patch("/delivery/orders/bad-id/assign")
        .set("Authorization", rider1.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/assign",
      "success",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/assign`)
        .set("Authorization", rider1.authHeader),
      200,
    );

    // PATCH /delivery/orders/{orderId}/reassign (admin only)
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/reassign",
      "auth",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/reassign`)
        .set("Authorization", rider1.authHeader)
        .send({ riderId: String(rider2.user._id) }),
      403,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/reassign",
      "validation",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/reassign`)
        .set("Authorization", admin.authHeader)
        .send({ riderId: "bad-id" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/reassign",
      "success",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/reassign`)
        .set("Authorization", admin.authHeader)
        .send({ riderId: String(rider2.user._id) }),
      200,
    );

    // PATCH /delivery/orders/{orderId}/collect
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/collect",
      "auth",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/collect`)
        .set("Authorization", rider1.authHeader),
      403,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/collect",
      "validation",
      await request(app)
        .patch("/delivery/orders/bad-id/collect")
        .set("Authorization", rider2.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/collect",
      "success",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/collect`)
        .set("Authorization", rider2.authHeader),
      200,
    );

    // PATCH /delivery/orders/{orderId}/stores/{storeId}/pickup
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/stores/{storeId}/pickup",
      "auth",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/stores/${storeA._id}/pickup`)
        .set("Authorization", rider1.authHeader),
      403,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/stores/{storeId}/pickup",
      "validation",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/stores/bad-id/pickup`)
        .set("Authorization", rider2.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/stores/{storeId}/pickup",
      "success",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/stores/${storeA._id}/pickup`)
        .set("Authorization", rider2.authHeader),
      200,
    );

    // PATCH /delivery/orders/{orderId}/start
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/start",
      "auth",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/start`)
        .set("Authorization", rider1.authHeader),
      403,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/start",
      "validation",
      await request(app)
        .patch("/delivery/orders/bad-id/start")
        .set("Authorization", rider2.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/start",
      "success",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/start`)
        .set("Authorization", rider2.authHeader),
      200,
    );

    // POST /orders/{orderId}/delivery-otp/regenerate
    tracker.expectStatus(
      "POST /orders/{orderId}/delivery-otp/regenerate",
      "auth",
      await request(app).post(`/orders/${codOrderId}/delivery-otp/regenerate`),
      401,
    );
    tracker.expectStatus(
      "POST /orders/{orderId}/delivery-otp/regenerate",
      "validation",
      await request(app)
        .post("/orders/bad-id/delivery-otp/regenerate")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "POST /orders/{orderId}/delivery-otp/regenerate",
      "failure",
      await request(app)
        .post(`/orders/${ordOnlineId}/delivery-otp/regenerate`)
        .set("Authorization", buyer.authHeader),
      409,
    );
    const regenRes = await request(app)
      .post(`/orders/${codOrderId}/delivery-otp/regenerate`)
      .set("Authorization", buyer.authHeader);
    tracker.expectStatus("POST /orders/{orderId}/delivery-otp/regenerate", "success", regenRes, 200);
    const otpCode = String(regenRes.body.data.confirmationCode);

    // PATCH /delivery/orders/{orderId}/deliver
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/deliver",
      "auth",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/deliver`)
        .set("Authorization", rider1.authHeader)
        .send({ confirmationCode: otpCode, codCashReceived: true }),
      403,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/deliver",
      "validation",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/deliver`)
        .set("Authorization", rider2.authHeader)
        .send({ confirmationCode: "12" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/deliver",
      "failure",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/deliver`)
        .set("Authorization", rider2.authHeader)
        .send({ confirmationCode: otpCode }),
      400,
    );
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/deliver",
      "success",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/deliver`)
        .set("Authorization", rider2.authHeader)
        .send({ confirmationCode: otpCode, codCashReceived: true }),
      200,
    );

    // Confirm delivered order cannot be reassigned or cancelled
    tracker.expectStatus(
      "PATCH /delivery/orders/{orderId}/reassign",
      "failure",
      await request(app)
        .patch(`/delivery/orders/${codOrderId}/reassign`)
        .set("Authorization", admin.authHeader)
        .send({ riderId: null }),
      409,
    );
    tracker.expectStatus(
      "PATCH /orders/{orderId}/cancel",
      "failure",
      await request(app)
        .patch(`/orders/${codOrderId}/cancel`)
        .set("Authorization", buyer.authHeader),
      409,
    );

    // Ensure Order model import used
    expect(await Order.countDocuments()).toBe(2);
  });
});
