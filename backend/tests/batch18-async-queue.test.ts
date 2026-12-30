import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Order from "../src/apis/order/models/order.model";
import Notification from "../src/apis/notifications/model/notification.model";
import Payment from "../src/apis/order/models/payment.model";
import PaymentSplit from "../src/apis/wallet/models/payment-split.model";
import {
  clearEmailTemplateCache,
  getEmailTemplateCacheStats,
  loadEmailTemplate,
} from "../src/apis/auth/services/email-template.service";
import jobQueue from "../src/services/job-queue.service";
import {
  expireAbandonedOnlineOrders,
  releaseEligiblePendingSplits,
  runLedgerReconciliationCheck,
} from "../src/services/background-jobs.service";
import { waitForPendingExternalNotifications } from "../src/apis/notifications/services/external-notification.service";
import { getSocketServer } from "../src/socket/socket.server";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

describe("Batch 18 — Async job queue, template cache, maintenance jobs & Socket.IO tuning", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("reads each email HTML template from disk only once per process", async () => {
    clearEmailTemplateCache();
    expect(getEmailTemplateCacheStats().diskReads).toBe(0);

    const loads = await Promise.all([
      loadEmailTemplate("email.template.html"),
      loadEmailTemplate("email.template.html"),
      loadEmailTemplate("email.template.html"),
      loadEmailTemplate("email-forget-password.html"),
      loadEmailTemplate("email-forget-password.html"),
    ]);

    expect(loads[0]).toContain("VerifyCode");
    expect(loads[3]).toContain("RESET_URL");
    const stats = getEmailTemplateCacheStats();
    expect(stats.diskReads).toBe(2);
    expect(stats.cachedCount).toBe(2);
  });

  it("retries transient job failures with backoff and sends permanent failures to redacted DLQ", async () => {
    let attempts = 0;
    jobQueue.registerHandler("test.flaky", async () => {
      attempts += 1;
      if (attempts < 3) throw new Error(`Transient fail #${attempts}`);
    });
    jobQueue.registerHandler("test.always_fail", async () => {
      throw new Error("Permanent SMTP outage for secret@example.com code 123456");
    });

    await jobQueue.enqueue("test.flaky", { orderId: "123" }, { maxRetries: 2, backoffMs: 0 });
    await jobQueue.enqueue(
      "test.always_fail",
      { to: "secret@example.com", otp: "123456" },
      { maxRetries: 1, backoffMs: 0 },
    );

    await jobQueue.waitForIdle();

    expect(attempts).toBe(3);
    const metrics = jobQueue.getMetrics();
    expect(metrics.mode).toBe("memory");
    expect(metrics.retried).toBe(3); // 2 retries for flaky + 1 retry for always_fail
    expect(metrics.completed).toBe(1);
    expect(metrics.failed).toBe(1);

    const dlq = jobQueue.getDeadLetterJobs();
    expect(dlq).toHaveLength(1);
    expect(dlq[0].jobName).toBe("test.always_fail");
    expect(dlq[0].payloadKeys).toEqual(["to", "otp"]);
    // DLQ must NOT persist raw OTP or secret values.
    expect(JSON.stringify(dlq[0])).not.toContain("123456");
    expect(JSON.stringify(dlq[0])).not.toContain("secret@example.com");
  });

  it("offloads order notifications onto jobQueue and runs maintenance jobs cleanly", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const cat = await Category.create({ name: "Home", slug: "home" });
    const store = await Store.create({
      name: "Cairo Home",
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
        {
          sku: "LMP-1",
          price: 200,
          stock: 5,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    } as any);
    const addr = await Address.create({
      userId: buyer.user._id,
      phone: buyer.user.phoneNumber,
      street: "10 Nile",
      city: "Cairo",
      distanceMark: "Bridge",
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prod.variants[0]._id), quantity: 1 });

    const orderRes = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" });
    expect(orderRes.status).toBe(201);

    await waitForPendingExternalNotifications();
    expect(
      await Notification.countDocuments({
        recipientId: buyer.user._id,
        type: "order_created",
      } as any),
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        recipientId: owner.user._id,
        type: "order_created",
      } as any),
    ).toBe(1);

    // Abandoned unpaid online order (>60 min old) vs recent unpaid online order.
    const oldDate = new Date(Date.now() - 90 * 60 * 1000);
    await Product.updateOne(
      { _id: prod._id, "variants._id": prod.variants[0]._id } as any,
      { $inc: { "variants.$.stock": -2 } },
    );
    const expiredOrder = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "10 Nile", city: "Cairo", distanceMark: "Bridge" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          status: "ready",
          items: [
            {
              productId: prod._id,
              variantId: prod.variants[0]._id,
              productNameSnapshot: prod.name,
              variantSnapshot: "Default",
              quantity: 2,
              unitPrice: 200,
              totalPrice: 400,
              inventoryDeducted: true,
            },
          ],
          subtotal: 400,
        },
      ],
      missingItems: [],
      orderStatus: "waiting_payment",
      payment: { method: "online", status: "pending", processedWebhookEventIds: [] },
      delivery: { status: "none" },
      totals: { itemsTotal: 400, deliveryFee: 35, grandTotal: 435 },
      statusHistory: [],
      createdAt: oldDate,
    } as any);

    const recentOrder = await Order.create({
      userId: buyer.user._id,
      buyerSnapshot: {
        name: buyer.user.name,
        phone: buyer.user.phoneNumber,
        address: { street: "10 Nile", city: "Cairo", distanceMark: "Bridge" },
      },
      stores: [
        {
          storeId: store._id,
          storeNameSnapshot: store.name,
          status: "ready",
          items: [
            {
              productId: prod._id,
              variantId: prod.variants[0]._id,
              productNameSnapshot: prod.name,
              variantSnapshot: "Default",
              quantity: 1,
              unitPrice: 200,
              totalPrice: 200,
              inventoryDeducted: false,
            },
          ],
          subtotal: 200,
        },
      ],
      missingItems: [],
      orderStatus: "waiting_payment",
      payment: { method: "online", status: "pending", processedWebhookEventIds: [] },
      delivery: { status: "none" },
      totals: { itemsTotal: 200, deliveryFee: 35, grandTotal: 235 },
      statusHistory: [],
    } as any);

    const sweep = await expireAbandonedOnlineOrders(60);
    expect(sweep.expiredCount).toBe(1);
    expect(sweep.orderIds).toEqual([String(expiredOrder._id)]);

    const freshExpired: any = await Order.findById(expiredOrder._id).lean();
    const freshRecent: any = await Order.findById(recentOrder._id).lean();
    expect(freshExpired.orderStatus).toBe("cancelled");
    expect(freshRecent.orderStatus).toBe("waiting_payment");

    // Stock restored (+2 back from 2 -> 4).
    const prodAfterSweep: any = await Product.findById(prod._id).lean();
    expect(prodAfterSweep.variants[0].stock).toBe(4);

    // Ledger invariant check passes cleanly.
    const recon = await runLedgerReconciliationCheck();
    expect(recon.isBalanced).toBe(true);

    // Verify split release sweep handles empty/pending cleanly without errors.
    expect(await Payment.countDocuments()).toBe(0);
    expect(await PaymentSplit.countDocuments()).toBe(0);
    const releaseRes = await releaseEligiblePendingSplits();
    expect(releaseRes.releasedOrders).toBe(0);
  });

  it("configures Socket.IO tuning parameters cleanly", () => {
    const io = getSocketServer();
    expect(io).toBeTruthy();
    const opts: any = (io as any).opts;
    expect(opts.pingInterval).toBe(25_000);
    expect(opts.pingTimeout).toBe(20_000);
    expect(opts.maxHttpBufferSize).toBe(100 * 1024);
    expect(opts.perMessageDeflate).toBe(false);
  });
});
