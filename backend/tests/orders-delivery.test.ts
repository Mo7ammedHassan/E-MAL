import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Cart from "../src/apis/cart/models/cart.model";
import Notification from "../src/apis/notifications/model/notification.model";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const createSeededMultiStore = async () => {
  const ownerA = await createTestUser({ role: Role.OWNER });
  const ownerB = await createTestUser({ role: Role.OWNER });
  const cat = await Category.create({ name: "General", slug: "general" });

  const storeA = await Store.create({
    name: "Store A",
    ownerId: ownerA.user._id,
    categoryId: cat._id,
    isActive: true,
    floor: "Floor 1",
  } as any);
  const storeB = await Store.create({
    name: "Store B",
    ownerId: ownerB.user._id,
    categoryId: cat._id,
    isActive: true,
    floor: "Floor 2",
  } as any);

  const prodA = await Product.create({
    name: "Item A",
    slug: "item-a",
    categoryId: cat._id,
    storeId: storeA._id,
    isActive: true,
    salesCount: 0,
    variants: [
      {
        sku: "SKU-A-1",
        price: 100,
        stock: 5,
        trackInventory: true,
        isDefault: true,
        attributes: [],
      },
    ],
  } as any);

  const prodB = await Product.create({
    name: "Item B",
    slug: "item-b",
    categoryId: cat._id,
    storeId: storeB._id,
    isActive: true,
    salesCount: 0,
    variants: [
      {
        sku: "SKU-B-1",
        price: 200,
        stock: 5,
        trackInventory: true,
        isDefault: true,
        attributes: [],
      },
    ],
  } as any);

  return { ownerA, ownerB, storeA, storeB, prodA, prodB };
};

describe("Multi-Store Orders, Inventory, Quote & Delivery Proof", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("blocks unverified email on checkout (A1) and matches quote to checkout totals", async () => {
    const { storeA, storeB, prodA, prodB } = await createSeededMultiStore();
    const unverified = await createTestUser({
      role: Role.USER,
      isEmailVerified: false,
    });
    const addr = await Address.create({
      userId: unverified.user._id,
      street: "10 Nile St",
      city: "القاهرة",
      distanceMark: "Tower A",
      phone: unverified.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", unverified.authHeader)
      .send({ variantId: String(prodA.variants[0]._id), quantity: 1 });

    const blocked = await request(app)
      .post("/orders")
      .set("Authorization", unverified.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" });
    expect(blocked.status).toBe(403);

    // Verified buyer multi-store quote vs checkout
    const buyer = await createTestUser({ role: Role.USER });
    const buyerAddr = await Address.create({
      userId: buyer.user._id,
      street: "10 Nile St",
      city: "القاهرة",
      distanceMark: "Tower A",
      phone: buyer.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodA.variants[0]._id), quantity: 1 });
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodB.variants[0]._id), quantity: 1 });

    const quoteRes = await request(app)
      .get(`/orders/quote?addressId=${String(buyerAddr._id)}`)
      .set("Authorization", buyer.authHeader);
    expect(quoteRes.status).toBe(200);
    expect(quoteRes.body.data.totals.deliveryFee).toBe(45);

    const orderRes = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(buyerAddr._id), paymentMethod: "cod" });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.order.totals.grandTotal).toBe(
      quoteRes.body.data.totals.grandTotal,
    );
    expect(orderRes.body.data.order.stores.length).toBe(2);
    expect(storeA.floor).toBe("Floor 1");
    expect(storeB.floor).toBe("Floor 2");
  });

  it("handles concurrent last-item checkout race with exactly 1 success and 1 409", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const cat = await Category.create({ name: "Limited", slug: "limited" });
    const store = await Store.create({
      name: "Flash Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const limited = await Product.create({
      name: "Last One",
      slug: "last-one",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "LAST-1",
          price: 150,
          stock: 1,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    } as any);

    const buyer1 = await createTestUser({ role: Role.USER });
    const buyer2 = await createTestUser({ role: Role.USER });
    const addr1 = await Address.create({
      userId: buyer1.user._id,
      street: "1 St",
      city: "Cairo",
      distanceMark: "G1",
      phone: buyer1.user.phoneNumber,
      isDefault: true,
    } as any);
    const addr2 = await Address.create({
      userId: buyer2.user._id,
      street: "2 St",
      city: "Cairo",
      distanceMark: "G2",
      phone: buyer2.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer1.authHeader)
      .send({ variantId: String(limited.variants[0]._id), quantity: 1 });
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer2.authHeader)
      .send({ variantId: String(limited.variants[0]._id), quantity: 1 });

    const [r1, r2] = await Promise.all([
      request(app)
        .post("/orders")
        .set("Authorization", buyer1.authHeader)
        .send({ addressId: String(addr1._id), paymentMethod: "cod" }),
      request(app)
        .post("/orders")
        .set("Authorization", buyer2.authHeader)
        .send({ addressId: String(addr2._id), paymentMethod: "cod" }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const freshProd = (await Product.findById(limited._id).lean()) as any;
    expect(freshProd.variants[0].stock).toBe(0);

    const c1 = (await Cart.findOne({ userId: buyer1.user._id } as any).lean()) as any;
    const c2 = (await Cart.findOne({ userId: buyer2.user._id } as any).lean()) as any;
    expect([c1.items.length, c2.items.length].sort((a, b) => a - b)).toEqual([0, 1]);
  });

  it("handles full store rejection -> accept-partial (recomputes fee & stock) -> cancel", async () => {
    const { ownerA, ownerB, storeA, storeB, prodA, prodB } =
      await createSeededMultiStore();
    const buyer = await createTestUser({ role: Role.USER });
    const addr = await Address.create({
      userId: buyer.user._id,
      street: "9 St",
      city: "Cairo",
      distanceMark: "Gate",
      phone: buyer.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodA.variants[0]._id), quantity: 2 });
    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodB.variants[0]._id), quantity: 1 });

    const created = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" });
    const orderId = created.body.data.order._id;
    expect(created.body.data.order.totals.deliveryFee).toBe(45);

    // Store A ready, Store B rejects full section
    const readyA = await request(app)
      .patch(`/store/${String(storeA._id)}/manage/orders/${orderId}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "ready" });
    expect(readyA.status).toBe(200);

    const rejB = await request(app)
      .patch(`/store/${String(storeB._id)}/manage/orders/${orderId}`)
      .set("Authorization", ownerB.authHeader)
      .send({ status: "rejected", rejectionReason: "Closed" });
    expect(rejB.status).toBe(200);

    const partial = await request(app)
      .patch(`/orders/${orderId}/accept-partial`)
      .set("Authorization", buyer.authHeader);
    expect(partial.status).toBe(200);
    expect(partial.body.data.order.stores.length).toBe(1);
    expect(partial.body.data.order.totals.deliveryFee).toBe(35);

    // Store B stock restored immediately; Store A still deducted
    expect(((await Product.findById(prodB._id).lean()) as any).variants[0].stock).toBe(5);
    expect(((await Product.findById(prodA._id).lean()) as any).variants[0].stock).toBe(3);

    // Cancel remaining restores Store A
    const cancelRes = await request(app)
      .patch(`/orders/${orderId}/cancel`)
      .set("Authorization", buyer.authHeader);
    expect(cancelRes.status).toBe(200);
    expect(((await Product.findById(prodA._id).lean()) as any).variants[0].stock).toBe(5);
  });

  it("guards dual rider assignment and enforces delivery OTP proof + COD cash receipt", async () => {
    const { ownerA, storeA, prodA } = await createSeededMultiStore();
    const buyer = await createTestUser({ role: Role.USER });
    const rider1 = await createTestUser({ role: Role.FULFILLMENT });
    const rider2 = await createTestUser({ role: Role.FULFILLMENT });
    const addr = await Address.create({
      userId: buyer.user._id,
      street: "5 St",
      city: "Cairo",
      distanceMark: "Park",
      phone: buyer.user.phoneNumber,
      isDefault: true,
    } as any);

    await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId: String(prodA.variants[0]._id), quantity: 2 });

    const created = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(addr._id), paymentMethod: "cod" });
    expect(created.status).toBe(201);
    const orderId = created.body.data.order._id;

    await request(app)
      .patch(`/store/${String(storeA._id)}/manage/orders/${orderId}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "ready" });

    // Dual concurrent rider assignment -> 1 success, 1 409
    const [a1, a2] = await Promise.all([
      request(app)
        .patch(`/delivery/orders/${orderId}/assign`)
        .set("Authorization", rider1.authHeader)
        .send({}),
      request(app)
        .patch(`/delivery/orders/${orderId}/assign`)
        .set("Authorization", rider2.authHeader)
        .send({}),
    ]);
    expect([a1.status, a2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const winnerHeader = a1.status === 200 ? rider1.authHeader : rider2.authHeader;

    expect(
      (
        await request(app)
          .patch(`/delivery/orders/${orderId}/collect`)
          .set("Authorization", winnerHeader)
      ).status,
    ).toBe(200);

    const startRes = await request(app)
      .patch(`/delivery/orders/${orderId}/start`)
      .set("Authorization", winnerHeader);
    expect(startRes.status).toBe(200);
    expect(startRes.body.data.order.delivery.hasConfirmationCode).toBe(true);
    expect("confirmationOtpHash" in startRes.body.data.order.delivery).toBe(false);

    // Extract customer OTP from notification
    const notif = await Notification.findOne({ recipientId: buyer.user._id } as any).lean();
    expect(notif).toBeTruthy();
    const otp = notif!.message.match(/\b(\d{6})\b/)![1];

    // Rider cannot use adminOverrideReason
    const overrideAttempt = await request(app)
      .patch(`/delivery/orders/${orderId}/deliver`)
      .set("Authorization", winnerHeader)
      .send({ adminOverrideReason: "Trying bypass" });
    expect(overrideAttempt.status).toBe(403);

    // Missing codCashReceived -> 400
    const noCashCheck = await request(app)
      .patch(`/delivery/orders/${orderId}/deliver`)
      .set("Authorization", winnerHeader)
      .send({ confirmationCode: otp });
    expect(noCashCheck.status).toBe(400);

    // Valid proof completes delivery and increments salesCount
    const delivered = await request(app)
      .patch(`/delivery/orders/${orderId}/deliver`)
      .set("Authorization", winnerHeader)
      .send({
        confirmationCode: otp,
        codCashReceived: true,
        proofPhotoUrl: "https://cdn.emall.eg/proofs/test.jpg",
      });
    expect(delivered.status).toBe(200);
    expect(delivered.body.data.order.orderStatus).toBe("delivered");
    expect(((await Product.findById(prodA._id).lean()) as any).salesCount).toBe(2);
  });
});
