import crypto from "crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import environment from "../src/config/environment";
import { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Order from "../src/apis/order/models/order.model";
import Payment from "../src/apis/order/models/payment.model";
import Wallet, { SYSTEM_WALLET_CODES } from "../src/apis/wallet/models/wallet.model";
import { expireAbandonedOnlineOrders } from "../src/services/background-jobs.service";
import { verifyAndParseKashierWebhook } from "../src/apis/order/services/payment-gateway.service";
import { refundOrderPayment } from "../src/apis/order/services/refund-order-payment.service";
import { updateOrderDeliveryStatus } from "../src/apis/order/services/update-order-delivery-status.service";
import { computeTestWebhookSignature } from "./setup";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const signKashierData = (data: Record<string, any>, secret: string): string => {
  const keys: string[] = data.signatureKeys;
  const query = keys
    .map((k) => `${k}=${data[k] === undefined || data[k] === null ? "" : String(data[k])}`)
    .join("&");
  return crypto.createHmac("sha256", secret).update(query).digest("hex");
};

async function createReadyOnlineOrder(price = 500) {
  const owner = await createTestUser({ role: Role.OWNER });
  const buyer = await createTestUser({ role: Role.USER });
  const accounting = await createTestUser({ role: Role.ACCOUNTING });
  const cat = await Category.create({
    name: `FinCat-${Math.random().toString(36).slice(2, 7)}`,
    slug: `fin-cat-${Math.random().toString(36).slice(2, 7)}`,
  });
  const store = await Store.create({
    name: `Fin Store ${Math.random().toString(36).slice(2, 7)}`,
    ownerId: owner.user._id,
    categoryId: cat._id,
    isActive: true,
    commissionRate: 0.1,
  } as any);
  const prod: any = await Product.create({
    name: `Fin Item ${Math.random().toString(36).slice(2, 7)}`,
    slug: `fin-item-${Math.random().toString(36).slice(2, 7)}`,
    categoryId: cat._id,
    storeId: store._id,
    isActive: true,
    variants: [
      {
        sku: `FI-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        price,
        stock: 10,
        trackInventory: true,
        isDefault: true,
        attributes: [],
      },
    ],
  } as any);
  const addr = await Address.create({
    userId: buyer.user._id,
    street: "10 Maadi",
    city: "Cairo",
    distanceMark: "Square",
    phone: buyer.user.phoneNumber,
    isDefault: true,
  } as any);

  await request(app)
    .post("/cart/item")
    .set("Authorization", buyer.authHeader)
    .send({ variantId: String(prod.variants[0]._id), quantity: 1 })
    .expect(200);

  const created = await request(app)
    .post("/orders")
    .set("Authorization", buyer.authHeader)
    .send({ addressId: String(addr._id), paymentMethod: "online" })
    .expect(201);

  const orderId = String(created.body.data.order._id);
  await request(app)
    .patch(`/store/${String(store._id)}/manage/orders/${orderId}`)
    .set("Authorization", owner.authHeader)
    .send({ status: "ready" })
    .expect(200);

  const payRes = await request(app)
    .post(`/orders/${orderId}/pay`)
    .set("Authorization", buyer.authHeader)
    .expect(200);

  return {
    owner,
    buyer,
    accounting,
    store,
    prod,
    addr,
    orderId,
    providerOrderId: String(payRes.body.data.payment.providerOrderId),
    paymentId: String(payRes.body.data.payment._id),
    grandTotal: Number(created.body.data.order.totals.grandTotal),
  };
}

describe("Batch 21 — Payment Webhooks, Late Capture, Timeout, Refund Idempotency & COD Cap", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("binds Kashier webhook fields strictly to HMAC signatureKeys and rejects unsigned identifier injection", () => {
    const prevSecret = environment.KASHIER_SECRET_KEY;
    (environment as any).KASHIER_SECRET_KEY = "kashier_test_secret_key_for_unit_checks_123456";
    try {
      const baseData = {
        orderId: "ORD-SIGNED-1",
        amount: 250,
        currency: "EGP",
        status: "SUCCESS",
        signatureKeys: ["orderId", "amount", "currency", "status"],
      };
      const sig = signKashierData(baseData, environment.KASHIER_SECRET_KEY!);

      // Valid signed payload succeeds.
      const parsed = verifyAndParseKashierWebhook({ data: baseData }, sig);
      expect(parsed.providerOrderId).toBe("ORD-SIGNED-1");
      expect(parsed.event).toBe("payment.succeeded");
      expect(parsed.transactionId).toBeUndefined();

      // Injecting unsigned merchantOrderId is rejected (401).
      expect(() =>
        verifyAndParseKashierWebhook(
          { data: { ...baseData, merchantOrderId: "ORD-VICTIM-9" } },
          sig,
        ),
      ).toThrow(/unsigned webhook identifier/i);

      // Injecting unsigned transactionId is rejected (401).
      expect(() =>
        verifyAndParseKashierWebhook(
          { data: { ...baseData, transactionId: "TX-FORGED-1" } },
          sig,
        ),
      ).toThrow(/unsigned webhook identifier/i);
    } finally {
      (environment as any).KASHIER_SECRET_KEY = prevSecret;
    }
  });

  it("rejects mismatched orderId and providerOrderId on internal payment webhook (400)", async () => {
    const orderA = await createReadyOnlineOrder(400);
    const orderB = await createReadyOnlineOrder(400);

    const payload = {
      eventId: "evt-cross-order-1",
      orderId: orderB.orderId,
      providerOrderId: orderA.providerOrderId,
      event: "payment.succeeded",
      amount: orderB.grandTotal,
      currency: "EGP",
    };
    const raw = JSON.stringify(payload);
    const res = await request(app)
      .post("/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", computeTestWebhookSignature(raw))
      .send(raw);

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/does not match payment record/i);
  });

  it("recovers late payment.succeeded on cancelled order into escrow refund_pending and reverses ledger on refund", async () => {
    const ctx = await createReadyOnlineOrder(600);

    await request(app)
      .patch(`/orders/${ctx.orderId}/cancel`)
      .set("Authorization", ctx.buyer.authHeader)
      .expect(200);

    const webhookPayload = {
      eventId: "evt-late-capture-1",
      providerOrderId: ctx.providerOrderId,
      transactionId: "gw_tx_late_001",
      event: "payment.succeeded",
      amount: ctx.grandTotal,
      currency: "EGP",
    };
    const raw = JSON.stringify(webhookPayload);
    const whRes = await request(app)
      .post("/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", computeTestWebhookSignature(raw))
      .send(raw);
    expect(whRes.status).toBe(200);

    const orderAfterWh: any = await Order.findById(ctx.orderId).lean();
    const paymentAfterWh: any = await Payment.findById(ctx.paymentId).lean();
    expect(orderAfterWh.orderStatus).toBe("cancelled");
    expect(orderAfterWh.payment.status).toBe("refund_pending");
    expect(paymentAfterWh.status).toBe("refund_pending");
    expect(paymentAfterWh.transactionId).toBe("gw_tx_late_001");

    // Accounting refunds the late capture -> escrow returns to 0 and all wallets sum to 0.
    const refRes = await request(app)
      .post(`/payments/${ctx.orderId}/refund`)
      .set("Authorization", ctx.accounting.authHeader)
      .send({ reason: "Late capture after cancellation" });
    expect(refRes.status).toBe(200);

    const orderAfterRef: any = await Order.findById(ctx.orderId).lean();
    expect(orderAfterRef.payment.status).toBe("refunded");

    const wallets: any[] = await Wallet.find({}).lean();
    const escrow = wallets.find((w) => w.code === SYSTEM_WALLET_CODES.ESCROW);
    expect(escrow?.availableBalance).toBe(0);
    const totalSum = wallets.reduce(
      (sum, w) => sum + w.availableBalance + w.pendingBalance + w.lockedBalance,
      0,
    );
    expect(totalSum).toBe(0);
  });

  it("measures unpaid online order expiry from waitingPaymentAt instead of createdAt", async () => {
    const ctx = await createReadyOnlineOrder(300);
    const twoHoursAgo = new Date(Date.now() - 120 * 60 * 1000);
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);

    // Old createdAt but recent waitingPaymentAt must NOT expire.
    await Order.collection.updateOne(
      { _id: (await Order.findById(ctx.orderId))!._id },
      { $set: { createdAt: twoHoursAgo, waitingPaymentAt: fiveMinAgo } },
    );
    const firstSweep = await expireAbandonedOnlineOrders(60);
    expect(firstSweep.orderIds).not.toContain(ctx.orderId);

    // Once waitingPaymentAt passes cutoff, it MUST expire.
    await Order.collection.updateOne(
      { _id: (await Order.findById(ctx.orderId))!._id },
      { $set: { waitingPaymentAt: twoHoursAgo } },
    );
    const secondSweep = await expireAbandonedOnlineOrders(60);
    expect(secondSweep.orderIds).toContain(ctx.orderId);
  });

  it("skips gateway refund call when refundTransactionId is already persisted on Payment", async () => {
    const ctx = await createReadyOnlineOrder(450);

    const whPayload = {
      eventId: "evt-ref-idem-1",
      providerOrderId: ctx.providerOrderId,
      transactionId: "gw_tx_ref_idem",
      event: "payment.succeeded",
      amount: ctx.grandTotal,
      currency: "EGP",
    };
    const raw = JSON.stringify(whPayload);
    await request(app)
      .post("/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", computeTestWebhookSignature(raw))
      .send(raw)
      .expect(200);

    await request(app)
      .patch(`/orders/${ctx.orderId}/cancel`)
      .set("Authorization", ctx.buyer.authHeader)
      .expect(200);

    // Simulate a previous attempt that succeeded at gateway and saved refundTransactionId before Phase 3 failed.
    await Payment.updateOne(
      { _id: ctx.paymentId } as any,
      {
        $set: {
          status: "refund_pending",
          refundTransactionId: "persisted_ref_tx_99",
          refundInProgress: false,
        },
      },
    );

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const result = await refundOrderPayment({
        orderId: ctx.orderId,
        actorId: String(ctx.accounting.user._id),
        reason: "Retry Phase 3",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(result.payment?.refundTransactionId).toBe("persisted_ref_tx_99");
      expect(result.order.payment.status).toBe("refunded");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("enforces COD cash-in-hand cap including candidate order total and serializes concurrent assignments", async () => {
    const prevCap = environment.DELIVERY_MAX_COD_CASH_IN_HAND;
    (environment as any).DELIVERY_MAX_COD_CASH_IN_HAND = 1000;
    try {
      const owner = await createTestUser({ role: Role.OWNER });
      const buyer = await createTestUser({ role: Role.USER });
      const rider = await createTestUser({ role: Role.FULFILLMENT });
      const cat = await Category.create({ name: "CodCapCat", slug: "cod-cap-cat" });
      const store = await Store.create({
        name: "CodCap Store",
        ownerId: owner.user._id,
        categoryId: cat._id,
        isActive: true,
      } as any);
      const prod: any = await Product.create({
        name: "Cod Item",
        slug: "cod-item",
        categoryId: cat._id,
        storeId: store._id,
        isActive: true,
        variants: [
          { sku: "COD-600", price: 600, stock: 10, trackInventory: true, isDefault: true },
          { sku: "COD-1200", price: 1200, stock: 10, trackInventory: true },
        ],
      } as any);
      const addr = await Address.create({
        userId: buyer.user._id,
        street: "5 Nasr City",
        city: "Cairo",
        distanceMark: "Mall",
        phone: buyer.user.phoneNumber,
        isDefault: true,
      } as any);

      const makeReadyCod = async (variantId: string) => {
        await request(app)
          .post("/cart/item")
          .set("Authorization", buyer.authHeader)
          .send({ variantId, quantity: 1 })
          .expect(200);
        const created = await request(app)
          .post("/orders")
          .set("Authorization", buyer.authHeader)
          .send({ addressId: String(addr._id), paymentMethod: "cod" })
          .expect(201);
        const orderId = String(created.body.data.order._id);
        await request(app)
          .patch(`/store/${String(store._id)}/manage/orders/${orderId}`)
          .set("Authorization", owner.authHeader)
          .send({ status: "ready" })
          .expect(200);
        return orderId;
      };

      // Single oversized order (> 1000 EGP cap) must be rejected immediately.
      const bigOrderId = await makeReadyCod(String(prod.variants[1]._id));
      const bigRes = await request(app)
        .patch(`/delivery/orders/${bigOrderId}/assign`)
        .set("Authorization", rider.authHeader);
      expect(bigRes.status).toBe(409);

      // Brand-new rider: concurrent first-time COD assignments MUST NOT E11000.
      const freshRider = await createTestUser({ role: Role.FULFILLMENT });
      const o1 = await makeReadyCod(String(prod.variants[0]._id));
      const o2 = await makeReadyCod(String(prod.variants[0]._id));
      const [a1, a2] = await Promise.all([
        request(app)
          .patch(`/delivery/orders/${o1}/assign`)
          .set("Authorization", freshRider.authHeader),
        request(app)
          .patch(`/delivery/orders/${o2}/assign`)
          .set("Authorization", freshRider.authHeader),
      ]);
      const statuses = [a1.status, a2.status].sort();
      expect(statuses).toEqual([200, 409]);
    } finally {
      (environment as any).DELIVERY_MAX_COD_CASH_IN_HAND = prevCap;
    }
  });

  it("delivers zero-total COD order cleanly without Payment amountMinor validation error", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const rider = await createTestUser({ role: Role.FULFILLMENT });
    const admin = await createTestUser({ role: Role.ADMIN });
    const cat = await Category.create({ name: "ZeroCat", slug: "zero-cat" });
    const store = await Store.create({
      name: "Zero Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod: any = await Product.create({
      name: "Free Sample",
      slug: "free-sample",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "FREE-1", price: 0, stock: 5, trackInventory: true, isDefault: true },
      ],
    } as any);
    const addr = await Address.create({
      userId: buyer.user._id,
      street: "1 Free St",
      city: "Cairo",
      distanceMark: "Park",
      phone: buyer.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prod.variants[0]._id), quantity: 1 })
      .expect(200);
    const created = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" })
      .expect(201);
    const orderId = String(created.body.data.order._id);

    // Zero out delivery fee directly to simulate DELIVERY_BASE_FEE=0 free order.
    await Order.collection.updateOne(
      { _id: (await Order.findById(orderId))!._id },
      { $set: { "totals.deliveryFee": 0, "totals.grandTotal": 0 } },
    );
    await request(app)
      .patch(`/store/${String(store._id)}/manage/orders/${orderId}`)
      .set("Authorization", owner.authHeader)
      .send({ status: "ready" })
      .expect(200);
    await updateOrderDeliveryStatus({
      orderId,
      status: "assigned",
      riderId: String(rider.user._id),
      actorId: String(rider.user._id),
      actorRole: Role.FULFILLMENT,
    });
    await updateOrderDeliveryStatus({
      orderId,
      status: "collecting",
      actorId: String(rider.user._id),
      actorRole: Role.FULFILLMENT,
    });
    await updateOrderDeliveryStatus({
      orderId,
      status: "on_the_way",
      actorId: String(rider.user._id),
      actorRole: Role.FULFILLMENT,
    });
    const delivered = await updateOrderDeliveryStatus({
      orderId,
      status: "delivered",
      actorId: String(admin.user._id),
      actorRole: Role.ADMIN,
      codCashReceived: true,
      adminOverrideReason: "Free sample test override",
    });

    expect(delivered.orderStatus).toBe("delivered");
    expect(delivered.payment.codSettlementStatus).toBe("settled");
    const codPaymentCount = await Payment.countDocuments({
      providerOrderId: `COD-${orderId}`,
    } as any);
    expect(codPaymentCount).toBe(0);
  });
});
