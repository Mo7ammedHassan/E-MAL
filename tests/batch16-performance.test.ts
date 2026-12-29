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
import { runHotQueryPlanAudit } from "../src/scripts/audit-query-plans";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

describe("Batch 16 — Cursor pagination, projections, and IXSCAN plan audit", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("paginates GET /orders, GET /notifications, GET /notifications/unread, and GET /products via keyset cursor with zero skips/duplicates", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const cat = await Category.create({ name: "Books", slug: "books" });
    const store = await Store.create({
      name: "Cairo Reads",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
      floor: "3",
    } as any);

    // Seed 5 products (2 sharing identical createdAt to verify _id tie-breaking!).
    const sharedDate = new Date("2026-12-20T10:00:00.000Z");
    const productDocs = [];
    for (let i = 0; i < 5; i++) {
      const p = await Product.create({
        name: `Novel Item ${i}`,
        slug: `novel-item-${i}`,
        categoryId: cat._id,
        storeId: store._id,
        isActive: true,
        variants: [
          {
            sku: `BK-${i}`,
            price: 100 + i * 10,
            stock: 10,
            trackInventory: true,
            isDefault: true,
            attributes: [],
          },
        ],
        createdAt: i < 2 ? sharedDate : new Date(sharedDate.getTime() + i * 1000),
      } as any);
      productDocs.push(p);
    }

    // Paginate GET /products with limit=2 using cursor.
    const seenProductIds: string[] = [];
    let prodCursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const url = prodCursor
        ? `/products?category=${cat.slug}&search=Novel&limit=2&cursor=${encodeURIComponent(prodCursor)}`
        : `/products?category=${cat.slug}&search=Novel&limit=2`;
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      for (const p of res.body.data.products) {
        seenProductIds.push(String(p._id));
      }
      if (!res.body.data.hasMore) {
        expect(res.body.data.nextCursor).toBeNull();
        break;
      }
      prodCursor = res.body.data.nextCursor;
      expect(prodCursor).toBeTruthy();
    }
    expect(seenProductIds).toHaveLength(5);
    expect(new Set(seenProductIds).size).toBe(5);

    // Reject invalid cursor & cursor with non-newest sort.
    expect(
      (await request(app).get("/products?cursor=not-a-valid-cursor")).status,
    ).toBe(400);
    expect(
      (
        await request(app).get(
          `/products?sort=price-asc&cursor=${encodeURIComponent(
            Buffer.from(
              JSON.stringify({
                createdAt: sharedDate.toISOString(),
                id: String(productDocs[0]._id),
              }),
            ).toString("base64url"),
          )}`,
        )
      ).status,
    ).toBe(400);

    // Seed 5 orders (2 sharing identical createdAt).
    const orderDocs = [];
    for (let i = 0; i < 5; i++) {
      const o = await Order.create({
        userId: buyer.user._id,
        buyerSnapshot: {
          name: buyer.user.name,
          phone: buyer.user.phoneNumber,
          address: { street: "5 St", city: "Cairo", distanceMark: "Gate" },
        },
        stores: [
          {
            storeId: store._id,
            storeNameSnapshot: store.name,
            status: "pending",
            items: [
              {
                productId: productDocs[0]._id,
                variantId: productDocs[0].variants[0]._id,
                productNameSnapshot: productDocs[0].name,
                variantSnapshot: "Default",
                quantity: 1,
                unitPrice: 100,
                totalPrice: 100,
              },
            ],
            subtotal: 100,
          },
        ],
        missingItems: [],
        orderStatus: "waiting_store_acceptance",
        payment: { method: "cod", status: "pending", processedWebhookEventIds: [] },
        delivery: { status: "none" },
        totals: { itemsTotal: 100, deliveryFee: 35, grandTotal: 135 },
        statusHistory: [],
        createdAt: i < 2 ? sharedDate : new Date(sharedDate.getTime() + i * 1000),
      } as any);
      orderDocs.push(o);
    }

    const seenOrderIds: string[] = [];
    let orderCursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const url = orderCursor
        ? `/orders?limit=2&cursor=${encodeURIComponent(orderCursor)}`
        : "/orders?limit=2";
      const res = await request(app)
        .get(url)
        .set("Authorization", buyer.authHeader);
      expect(res.status).toBe(200);
      for (const o of res.body.data.orders) {
        seenOrderIds.push(String(o._id));
      }
      if (!res.body.data.hasMore) {
        expect(res.body.data.nextCursor).toBeNull();
        break;
      }
      orderCursor = res.body.data.nextCursor;
    }
    expect(seenOrderIds).toHaveLength(5);
    expect(new Set(seenOrderIds).size).toBe(5);
    expect(
      (
        await request(app)
          .get("/orders?cursor=bad!!!")
          .set("Authorization", buyer.authHeader)
      ).status,
    ).toBe(400);

    // Seed 5 notifications (3 unread, 2 read).
    for (let i = 0; i < 5; i++) {
      await Notification.create({
        recipientId: buyer.user._id,
        title: `Notif ${i}`,
        message: `Body ${i}`,
        type: "order_created",
        entityType: "order",
        entityId: orderDocs[0]._id,
        isRead: i >= 3,
        createdAt: i < 2 ? sharedDate : new Date(sharedDate.getTime() + i * 1000),
      } as any);
    }

    const seenUnreadIds: string[] = [];
    let notifCursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const url = notifCursor
        ? `/notifications/unread?limit=2&cursor=${encodeURIComponent(notifCursor)}`
        : "/notifications/unread?limit=2";
      const res = await request(app)
        .get(url)
        .set("Authorization", buyer.authHeader);
      expect(res.status).toBe(200);
      for (const n of res.body.data.notifications) {
        seenUnreadIds.push(String(n._id));
      }
      if (!res.body.data.hasMore) {
        expect(res.body.data.nextCursor).toBeNull();
        break;
      }
      notifCursor = res.body.data.nextCursor;
    }
    expect(seenUnreadIds).toHaveLength(3);
    expect(new Set(seenUnreadIds).size).toBe(3);

    // Paginate GET /notifications (all 5).
    const seenAllNotifIds: string[] = [];
    let allNotifCursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const url = allNotifCursor
        ? `/notifications?limit=2&cursor=${encodeURIComponent(allNotifCursor)}`
        : "/notifications?limit=2";
      const res = await request(app)
        .get(url)
        .set("Authorization", buyer.authHeader);
      expect(res.status).toBe(200);
      for (const n of res.body.data.notifications) {
        seenAllNotifIds.push(String(n._id));
      }
      if (!res.body.data.hasMore) {
        expect(res.body.data.nextCursor).toBeNull();
        break;
      }
      allNotifCursor = res.body.data.nextCursor;
    }
    expect(seenAllNotifIds).toHaveLength(5);
    expect(new Set(seenAllNotifIds).size).toBe(5);

    // Empty product result in cursor mode returns consistent shape.
    const emptyCursorRes = await request(app).get(
      `/products?category=nonexistent-slug&cursor=${encodeURIComponent(
        Buffer.from(
          JSON.stringify({
            createdAt: sharedDate.toISOString(),
            id: String(productDocs[0]._id),
          }),
        ).toString("base64url"),
      )}`,
    );
    expect(emptyCursorRes.status).toBe(200);
    expect(emptyCursorRes.body.data).toEqual({
      products: [],
      limit: 24,
      hasMore: false,
      nextCursor: null,
    });

    // Verify lean address read still works cleanly without __v.
    const addr = await Address.create({
      userId: buyer.user._id,
      phone: buyer.user.phoneNumber,
      street: "11 St",
      city: "Cairo",
      distanceMark: "Park",
      isDefault: true,
    } as any);
    const addrRes = await request(app)
      .get(`/addresses/${addr._id}`)
      .set("Authorization", buyer.authHeader);
    expect(addrRes.status).toBe(200);
    expect(addrRes.body.data.address).toBeTruthy();
    expect(addrRes.body.data.address.street).toBe("11 St");
    expect(addrRes.body.data.address.__v).toBeUndefined();
  });

  it("uses IXSCAN (zero COLLSCAN) on all hot queries", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const rider = await createTestUser({ role: Role.FULFILLMENT });
    const cat = await Category.create({ name: "AuditCat", slug: "audit-cat" });
    const store = await Store.create({
      name: "Audit Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);

    const plans = await runHotQueryPlanAudit({
      storeId: store._id as any,
      userId: buyer.user._id as any,
      riderId: rider.user._id as any,
    });

    for (const plan of plans) {
      expect(plan.hasCollscan, `${plan.name} used COLLSCAN (${plan.stages.join("->")})`).toBe(false);
    }
  });
});
