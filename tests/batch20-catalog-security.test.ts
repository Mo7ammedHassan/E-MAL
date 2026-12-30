import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import User from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Cart from "../src/apis/cart/models/cart.model";
import WishList from "../src/apis/wish-list/models/wish-list.model";
import PushSubscription from "../src/apis/notifications/model/push-subscription.model";
import { createNotification } from "../src/apis/notifications/services/create-notification.service";
import { NotificationEvent } from "../src/apis/notifications/constants/notification.constants";
import {
  sentPushNotificationsInTest,
  waitForPendingExternalNotifications,
} from "../src/apis/notifications/services/external-notification.service";
import { isPrivateOrLocalHost } from "../src/apis/notifications/validations/notification.validation";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

describe("Batch 20 — Multi-Tenant Catalog Security, Injection, SSRF & Cart/Wishlist Atomicity", () => {
  beforeEach(async () => {
    sentPushNotificationsInTest.length = 0;
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("blocks cross-tenant variant _id hijacking and duplicate variant _ids on store product update", async () => {
    const ownerA = await createTestUser({ role: Role.OWNER });
    const ownerB = await createTestUser({ role: Role.OWNER });
    const cat = await Category.create({ name: "SecCat", slug: "sec-cat" });

    const storeA = await Store.create({
      name: "Store A",
      ownerId: ownerA.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const storeB = await Store.create({
      name: "Store B",
      ownerId: ownerB.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);

    const productA: any = await Product.create({
      name: "Product A",
      slug: "product-a",
      categoryId: cat._id,
      storeId: storeA._id,
      isActive: true,
      variants: [
        { sku: "A-1", price: 100, stock: 5, trackInventory: true, isDefault: true },
      ],
    } as any);
    const productB: any = await Product.create({
      name: "Product B",
      slug: "product-b",
      categoryId: cat._id,
      storeId: storeB._id,
      isActive: true,
      variants: [
        { sku: "B-1", price: 250, stock: 5, trackInventory: true, isDefault: true },
      ],
    } as any);

    const variantAId = String(productA.variants[0]._id);
    const variantBId = String(productB.variants[0]._id);

    // Attempt to hijack Store B's variant _id inside Store A's product.
    const hijackRes = await request(app)
      .patch(`/store/${storeA._id}/manage/products/${productA._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({
        variants: [{ _id: variantBId, sku: "A-HIJACK", price: 1, stock: 10 }],
      });
    expect(hijackRes.status).toBe(400);
    expect(hijackRes.body.message).toMatch(/does not belong to this product/i);

    // Attempt to duplicate Store A's own variant _id in the same update.
    const dupRes = await request(app)
      .patch(`/store/${storeA._id}/manage/products/${productA._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({
        variants: [
          { _id: variantAId, sku: "A-1", price: 100, stock: 5 },
          { _id: variantAId, sku: "A-2", price: 120, stock: 5 },
        ],
      });
    expect(dupRes.status).toBe(400);
    expect(dupRes.body.message).toMatch(/duplicate variant _id/i);

    // Legitimate update with own _id (including uppercase hex) still works.
    const okRes = await request(app)
      .patch(`/store/${storeA._id}/manage/products/${productA._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({
        variants: [{ _id: variantAId.toUpperCase(), sku: "A-1", price: 110, stock: 6 }],
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.product.variants[0]._id).toBe(variantAId);
    expect(okRes.body.data.product.variants[0].price).toBe(110);

    // MongoDB unique index prevents duplicate variants._id even at DB layer.
    await expect(
      Product.collection.insertOne({
        name: "Bypass Product",
        slug: "bypass-product",
        categoryId: cat._id,
        storeId: storeA._id,
        isActive: true,
        variants: [{ _id: productB.variants[0]._id, sku: "BYP-1", price: 50, stock: 1 }],
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("prevents MongoDB aggregation expression injection in GET /products", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const cat = await Category.create({ name: "InjCat", slug: "inj-cat" });
    const store = await Store.create({
      name: "Inj Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    await Product.create({
      name: "Red Shirt",
      slug: "red-shirt",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "SHIRT-RED",
          price: 200,
          stock: 10,
          trackInventory: true,
          isDefault: true,
          attributes: [{ name: "color", value: "red" }],
        },
      ],
    } as any);

    // $$UNDEF used to trigger 500 Use of undefined variable; now treated as literal string.
    const undefRes = await request(app).get("/products?color=$$UNDEF");
    expect(undefRes.status).toBe(200);
    expect(undefRes.body.data.products).toHaveLength(0);

    // $$a.name key is rejected by validation (not allowed catchall key).
    const keyInjRes = await request(app).get("/products?$$a.name=$$a.value");
    expect(keyInjRes.status).toBe(400);

    // Valid attribute filter still works.
    const validRes = await request(app).get("/products?color=red");
    expect(validRes.status).toBe(200);
    expect(validRes.body.data.products).toHaveLength(1);
  });

  it("blocks trailing-dot and private/embedded IPv6 SSRF hosts", () => {
    expect(isPrivateOrLocalHost("localhost.")).toBe(true);
    expect(isPrivateOrLocalHost("metadata.google.internal.")).toBe(true);
    expect(isPrivateOrLocalHost("foo.local.")).toBe(true);
    expect(isPrivateOrLocalHost("fe81::1")).toBe(true);
    expect(isPrivateOrLocalHost("febf::abcd")).toBe(true);
    expect(isPrivateOrLocalHost("64:ff9b::127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalHost("64:ff9b::7f00:1")).toBe(true);
    expect(isPrivateOrLocalHost("::127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalHost("::ffff:7f00:1")).toBe(true);
    expect(isPrivateOrLocalHost("::ffff:a9fe:a9fe")).toBe(true);
    expect(isPrivateOrLocalHost("2002:7f00:0001::")).toBe(true);
    expect(isPrivateOrLocalHost("2001:0000:4136:e378:8000:63bf:3fff:fdd2")).toBe(true);
    expect(isPrivateOrLocalHost("::7f00")).toBe(true);
    expect(isPrivateOrLocalHost("0:0:0:0:0:0:0:1")).toBe(true);
    expect(isPrivateOrLocalHost("0:0:0:0:0:ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalHost("0:0:0:0:0:ffff:7f00:1")).toBe(true);
    expect(isPrivateOrLocalHost("0064:ff9b::7f00:1")).toBe(true);
    expect(isPrivateOrLocalHost("fe80::1%eth0")).toBe(true);

    // Legitimate public push host and public IPv4-mapped IPv6 stay allowed.
    expect(isPrivateOrLocalHost("fcm.googleapis.com")).toBe(false);
    expect(isPrivateOrLocalHost("::ffff:8.8.8.8")).toBe(false);
    expect(isPrivateOrLocalHost("::ffff:0808:0808")).toBe(false);
  });

  it("does not dispatch Web Push notifications to deactivated or soft-deleted users", async () => {
    const activeUser = await createTestUser({ role: Role.USER });
    const inactiveUser = await createTestUser({ role: Role.USER });

    await PushSubscription.create({
      userId: activeUser.user._id,
      endpoint: "https://fcm.googleapis.com/fcm/send/active-token-12345",
      keys: { p256dh: "p256dh_active_key_12345", auth: "auth_active_1234" },
      isActive: true,
    } as any);
    await PushSubscription.create({
      userId: inactiveUser.user._id,
      endpoint: "https://fcm.googleapis.com/fcm/send/inactive-token-12345",
      keys: { p256dh: "p256dh_inactive_key_12345", auth: "auth_inactive_1234" },
      isActive: true,
    } as any);

    await User.updateOne(
      { _id: inactiveUser.user._id },
      { $set: { isActive: false } },
    );

    await createNotification({
      recipientId: inactiveUser.user._id as any,
      type: NotificationEvent.order_ready,
      title: "Order ready",
      message: "Should not push",
      entityType: "order",
      entityId: String(inactiveUser.user._id),
    });
    await createNotification({
      recipientId: activeUser.user._id as any,
      type: NotificationEvent.order_ready,
      title: "Order ready",
      message: "Should push",
      entityType: "order",
      entityId: String(activeUser.user._id),
    });
    await waitForPendingExternalNotifications();

    expect(sentPushNotificationsInTest).toHaveLength(1);
    expect(sentPushNotificationsInTest[0].userId).toBe(String(activeUser.user._id));
  });

  it("handles concurrent cart/wishlist removals and decreases atomically without losing updates", async () => {
    const customer = await createTestUser({ role: Role.USER });
    const owner = await createTestUser({ role: Role.OWNER });
    const cat = await Category.create({ name: "AtomCat", slug: "atom-cat" });
    const store = await Store.create({
      name: "Atom Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const product: any = await Product.create({
      name: "Atom Product",
      slug: "atom-product",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "AT-1", price: 50, stock: 20, trackInventory: true, isDefault: true },
        { sku: "AT-2", price: 60, stock: 20, trackInventory: true },
        { sku: "AT-3", price: 70, stock: 20, trackInventory: true },
      ],
    } as any);
    const [v1, v2, v3] = product.variants.map((v: any) => String(v._id));

    for (const vid of [v1, v2, v3]) {
      const addCart = await request(app)
        .post("/cart/item")
        .set("Authorization", customer.authHeader)
        .send({ variantId: vid, quantity: 3 });
      expect([200, 201]).toContain(addCart.status);
      const addWish = await request(app)
        .post("/wishlist/item")
        .set("Authorization", customer.authHeader)
        .send({ variantId: vid });
      expect([200, 201]).toContain(addWish.status);
    }

    // Verify GET /cart and GET /wishlist compute pricing correctly with populated IDs.
    const getCartRes = await request(app)
      .get("/cart")
      .set("Authorization", customer.authHeader);
    expect(getCartRes.status).toBe(200);
    expect(getCartRes.body.data.totalPrice).toBe(540);
    expect(getCartRes.body.data.items[0].isPriceAvailable).toBe(true);

    const getWishRes = await request(app)
      .get("/wishlist")
      .set("Authorization", customer.authHeader);
    expect(getWishRes.status).toBe(200);
    expect(getWishRes.body.data.items[0].isAvailable).toBe(true);
    expect(getWishRes.body.data.items[0].unitPrice).toBeGreaterThan(0);

    // Remove v1 and v2 concurrently while decreasing v3 — none should resurrect.
    const [r1, r2, d3] = await Promise.all([
      request(app)
        .delete(`/cart/item/${v1}`)
        .set("Authorization", customer.authHeader),
      request(app)
        .delete(`/cart/item/${v2}`)
        .set("Authorization", customer.authHeader),
      request(app)
        .patch(`/cart/item/${v3}/decrease`)
        .set("Authorization", customer.authHeader)
        .send({ quantity: 1 }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(d3.status).toBe(200);

    const cartDoc: any = await Cart.findOne({ userId: customer.user._id }).lean();
    expect(cartDoc.items).toHaveLength(1);
    expect(String(cartDoc.items[0].variantId)).toBe(v3);
    expect(cartDoc.items[0].quantity).toBe(2);

    // Decreasing v3 down to 0 removes it.
    await request(app)
      .patch(`/cart/item/${v3}/decrease`)
      .set("Authorization", customer.authHeader)
      .send({ quantity: 2 })
      .expect(200);
    const emptyCart: any = await Cart.findOne({ userId: customer.user._id }).lean();
    expect(emptyCart.items).toHaveLength(0);

    // Concurrent wishlist removals keep only v3.
    const [w1, w2] = await Promise.all([
      request(app)
        .delete(`/wishlist/item/${v1}`)
        .set("Authorization", customer.authHeader),
      request(app)
        .delete(`/wishlist/item/${v2}`)
        .set("Authorization", customer.authHeader),
    ]);
    expect(w1.status).toBe(200);
    expect(w2.status).toBe(200);
    const wishDoc: any = await WishList.findOne({ userId: customer.user._id }).lean();
    expect(wishDoc.items).toHaveLength(1);
    expect(String(wishDoc.items[0].variantId)).toBe(v3);
  });
});
