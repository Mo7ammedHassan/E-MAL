import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Notification from "../src/apis/notifications/model/notification.model";
import PaymentSplit from "../src/apis/wallet/models/payment-split.model";
import Wallet from "../src/apis/wallet/models/wallet.model";
import WalletTransaction from "../src/apis/wallet/models/wallet-transaction.model";
import { computeTestWebhookSignature } from "./setup";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

describe("Payments, Double-Entry Wallets, Commissions, Payouts & COD Settlement", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("rejects unsigned webhook, settles signed webhook idempotently, respects commission overrides, and refunds cleanly", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const accounting = await createTestUser({ role: Role.ACCOUNTING });
    const cat = await Category.create({
      name: "Luxury",
      slug: "luxury",
      commissionRate: 0.15,
    });
    const store = await Store.create({
      name: "Luxury Watch",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
      commissionRate: 0.05,
    } as any);
    const prod = await Product.create({
      name: "Watch",
      slug: "watch",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "W-1", price: 1000, stock: 5, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);
    const addr = await Address.create({
      userId: buyer.user._id,
      street: "12 Zamalek",
      city: "Cairo",
      distanceMark: "Club",
      phone: buyer.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prod.variants[0]._id), quantity: 1 });

    const created = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "online" });
    expect(created.status).toBe(201);
    const order = created.body.data.order;
    const orderId = order._id;

    await request(app)
      .patch(`/store/${String(store._id)}/manage/orders/${orderId}`)
      .set("Authorization", owner.authHeader)
      .send({ status: "ready" });

    const paySession = await request(app)
      .post(`/orders/${orderId}/pay`)
      .set("Authorization", buyer.authHeader);
    expect(paySession.status).toBe(200);
    const providerOrderId = paySession.body.data.payment.providerOrderId;

    // Unsigned webhook rejected (401)
    const unsigned = await request(app)
      .post("/payments/webhook")
      .send({
        eventId: "evt_unsig",
        providerOrderId,
        event: "payment.succeeded",
        amount: order.totals.grandTotal,
        currency: "EGP",
      });
    expect(unsigned.status).toBe(401);
    expect(unsigned.body.order).toBeUndefined();

    // Signed webhook succeeds and returns minimal { status: "ok" }
    const rawPayload = JSON.stringify({
      eventId: "evt_ok_1",
      providerOrderId,
      transactionId: "sbx_txn_1",
      event: "payment.succeeded",
      amount: order.totals.grandTotal,
      currency: "EGP",
    });
    const sig = computeTestWebhookSignature(rawPayload);

    const whOk = await request(app)
      .post("/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", sig)
      .send(rawPayload);
    expect(whOk.status).toBe(200);
    expect(whOk.body).toEqual({ status: "ok" });

    const txCountBeforeReplay = await WalletTransaction.countDocuments({
      orderId,
    } as any);

    // Replaying exact signed webhook is idempotent (no double credit)
    const whReplay = await request(app)
      .post("/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", sig)
      .send(rawPayload);
    expect(whReplay.status).toBe(200);

    const txCountAfterReplay = await WalletTransaction.countDocuments({
      orderId,
    } as any);
    expect(txCountAfterReplay).toBe(txCountBeforeReplay);
    expect(await PaymentSplit.countDocuments({ orderId } as any)).toBe(1);

    // Store override 5% applied (1000 EGP -> 50 EGP commission, 950 EGP net)
    const split = (await PaymentSplit.findOne({ orderId } as any).lean()) as any;
    expect(split.commissionRate).toBe(0.05);
    expect(split.commissionAmount).toBe(5000);
    expect(split.netPayoutAmount).toBe(95000);

    // Customer order response strips commission fields
    const custOrder = await request(app)
      .get(`/orders/${orderId}`)
      .set("Authorization", buyer.authHeader);
    expect("commissionRate" in custOrder.body.data.order.stores[0]).toBe(false);

    // Cancel + refund via accounting reverses splits & keeps ledger balanced
    await request(app)
      .patch(`/orders/${orderId}/cancel`)
      .set("Authorization", buyer.authHeader);

    const refundRes = await request(app)
      .post(`/payments/${orderId}/refund`)
      .set("Authorization", accounting.authHeader)
      .send({ reason: "Customer cancelled" });
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.data.order.payment.status).toBe("refunded");

    const dash = await request(app)
      .get("/accounting/dashboard")
      .set("Authorization", accounting.authHeader);
    expect(dash.status).toBe(200);
    expect(dash.body.data.ledgerInvariant.isBalanced).toBe(true);
    expect(dash.body.data.ledgerInvariant.totalWalletsNetMinor).toBe(0);
  });

  it("completes COD settlement -> payout method -> payout reject/approve/pay -> balanced ledger & CSV export", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const rider = await createTestUser({ role: Role.FULFILLMENT });
    const accounting = await createTestUser({ role: Role.ACCOUNTING });
    const cat = await Category.create({ name: "Home", slug: "home" });
    const store = await Store.create({
      name: "Home Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod = await Product.create({
      name: "Lamp",
      slug: "lamp",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "L-1", price: 500, stock: 5, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);
    const addr = await Address.create({
      userId: buyer.user._id,
      street: "3 Heliopolis",
      city: "Cairo",
      distanceMark: "Square",
      phone: buyer.user.phoneNumber,
      isDefault: true,
    } as any);

    // Place and deliver COD order
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prod.variants[0]._id), quantity: 1 });
    const ordRes = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" });
    expect(ordRes.status).toBe(201);
    const orderId = ordRes.body.data.order._id;

    await request(app)
      .patch(`/store/${String(store._id)}/manage/orders/${orderId}`)
      .set("Authorization", owner.authHeader)
      .send({ status: "ready" });
    await request(app)
      .patch(`/delivery/orders/${orderId}/assign`)
      .set("Authorization", rider.authHeader)
      .send({});
    await request(app)
      .patch(`/delivery/orders/${orderId}/collect`)
      .set("Authorization", rider.authHeader);
    await request(app)
      .patch(`/delivery/orders/${orderId}/start`)
      .set("Authorization", rider.authHeader);
    const notif = await Notification.findOne({ recipientId: buyer.user._id } as any).lean();
    const otp = notif!.message.match(/\b(\d{6})\b/)![1];
    const delivRes = await request(app)
      .patch(`/delivery/orders/${orderId}/deliver`)
      .set("Authorization", rider.authHeader)
      .send({ confirmationCode: otp, codCashReceived: true });
    expect(delivRes.status).toBe(200);

    // Owner cannot settle COD
    const ownerSettle = await request(app)
      .post("/accounting/cod/settle")
      .set("Authorization", owner.authHeader)
      .send({ riderId: String(rider.user._id) });
    expect(ownerSettle.status).toBe(403);

    // Accounting settles COD -> store availableBalance = 450 EGP (10% default commission on 500)
    const settleRes = await request(app)
      .post("/accounting/cod/settle")
      .set("Authorization", accounting.authHeader)
      .send({ riderId: String(rider.user._id), orderIds: [orderId] });
    expect(settleRes.status).toBe(200);

    const storeWallet = (await Wallet.findOne({ storeId: store._id } as any).lean()) as any;
    expect(storeWallet.availableBalance).toBe(45000);

    // Store adds masked payout method
    const pmRes = await request(app)
      .post(`/store/${String(store._id)}/manage/payout-methods`)
      .set("Authorization", owner.authHeader)
      .send({
        type: "VODAFONE",
        accountName: "Home Owner",
        accountReference: "01099887766",
      });
    expect(pmRes.status).toBe(201);
    expect(pmRes.body.data.payoutMethod.maskedReference).toBe("*******7766");
    expect("accountReference" in pmRes.body.data.payoutMethod).toBe(false);
    const methodId = pmRes.body.data.payoutMethod._id;

    // Over-balance payout fails (409)
    const overPayout = await request(app)
      .post(`/store/${String(store._id)}/manage/payouts`)
      .set("Authorization", owner.authHeader)
      .send({ payoutMethodId: methodId, amount: 500 });
    expect(overPayout.status).toBe(409);

    // Payout #1 rejected -> funds restored
    const p1 = await request(app)
      .post(`/store/${String(store._id)}/manage/payouts`)
      .set("Authorization", owner.authHeader)
      .send({ payoutMethodId: methodId, amount: 150 });
    expect(p1.status).toBe(201);

    const rej = await request(app)
      .patch(`/accounting/payouts/${p1.body.data.payout._id}/reject`)
      .set("Authorization", accounting.authHeader)
      .send({ rejectionReason: "Name mismatch" });
    expect(rej.status).toBe(200);
    expect(
      ((await Wallet.findOne({ storeId: store._id } as any).lean()) as any)
        .availableBalance,
    ).toBe(45000);

    // Payout #2 approved -> paid
    const p2 = await request(app)
      .post(`/store/${String(store._id)}/manage/payouts`)
      .set("Authorization", owner.authHeader)
      .send({ payoutMethodId: methodId, amount: 200 });
    expect(p2.status).toBe(201);

    expect(
      (
        await request(app)
          .patch(`/accounting/payouts/${p2.body.data.payout._id}/approve`)
          .set("Authorization", accounting.authHeader)
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .patch(`/accounting/payouts/${p2.body.data.payout._id}/pay`)
          .set("Authorization", accounting.authHeader)
          .send({ transferReference: "VF-TXN-12345" })
      ).status,
    ).toBe(200);

    // Final invariant & CSV export
    const dash = await request(app)
      .get("/accounting/dashboard")
      .set("Authorization", accounting.authHeader);
    expect(dash.status).toBe(200);
    expect(dash.body.data.ledgerInvariant.isBalanced).toBe(true);
    expect(dash.body.data.ledgerInvariant.totalWalletsNetMinor).toBe(0);

    const csvRes = await request(app)
      .get("/accounting/ledger?format=csv")
      .set("Authorization", accounting.authHeader);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("createdAt,journalId,type,direction,bucket");
  });
});
