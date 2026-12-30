import mongoose from "mongoose";
import { afterAll, beforeEach, describe, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Notification from "../src/apis/notifications/model/notification.model";
import { createCoverageTracker } from "./helpers/route-coverage";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const MISSING_ID = new mongoose.Types.ObjectId().toHexString();

describe("API Coverage — Cart (6), Wishlist (4), Notifications (9) = 19 ops", () => {
  const tracker = createCoverageTracker(["Cart", "Wishlist", "Notifications"]);

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
    tracker.assertCovered();
  });

  it("covers all Cart and Wishlist routes (authenticated, guest, validation, and failures)", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });
    const cat = await Category.create({ name: "Home", slug: "home" });
    const store = await Store.create({
      name: "Home Store",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
    } as any);
    const prod = await Product.create({
      name: "Ceramic Mug",
      slug: "ceramic-mug",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "MUG-1", price: 80, stock: 10, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);
    const variantId = String(prod.variants[0]._id);

    const guestRes = await request(app).post("/auth/guest");
    const guestToken = guestRes.body.data.guestToken as string;

    // GET /cart (guest + authenticated)
    tracker.expectStatus("GET /cart", "auth", await request(app).get("/cart"), 401);
    tracker.expectStatus(
      "GET /cart",
      "success",
      await request(app).get("/cart").set("x-guest-session", guestToken),
      200,
    );
    tracker.expectStatus(
      "GET /cart",
      "success",
      await request(app).get("/cart").set("Authorization", buyer.authHeader),
      200,
    );

    // POST /cart/item
    tracker.expectStatus(
      "POST /cart/item",
      "auth",
      await request(app).post("/cart/item").send({ variantId, quantity: 1 }),
      401,
    );
    tracker.expectStatus(
      "POST /cart/item",
      "validation",
      await request(app)
        .post("/cart/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId: "bad-id", quantity: -1 }),
      400,
    );
    tracker.expectStatus(
      "POST /cart/item",
      "failure",
      await request(app)
        .post("/cart/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId: MISSING_ID, quantity: 1 }),
      404,
    );
    tracker.expectStatus(
      "POST /cart/item",
      "success",
      await request(app)
        .post("/cart/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId, quantity: 4 }),
      200,
    );

    // PATCH /cart/item/{variantId}/decrease
    tracker.expectStatus(
      "PATCH /cart/item/{variantId}/decrease",
      "auth",
      await request(app).patch(`/cart/item/${variantId}/decrease`),
      401,
    );
    tracker.expectStatus(
      "PATCH /cart/item/{variantId}/decrease",
      "validation",
      await request(app)
        .patch("/cart/item/bad-id/decrease")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /cart/item/{variantId}/decrease",
      "success",
      await request(app)
        .patch(`/cart/item/${variantId}/decrease`)
        .set("Authorization", buyer.authHeader)
        .send({ quantity: 1 }),
      200,
    );

    // PATCH /cart/items/{variantId}/decrease (plural alias)
    tracker.expectStatus(
      "PATCH /cart/items/{variantId}/decrease",
      "auth",
      await request(app).patch(`/cart/items/${variantId}/decrease`),
      401,
    );
    tracker.expectStatus(
      "PATCH /cart/items/{variantId}/decrease",
      "validation",
      await request(app)
        .patch("/cart/items/bad-id/decrease")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /cart/items/{variantId}/decrease",
      "success",
      await request(app)
        .patch(`/cart/items/${variantId}/decrease`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // DELETE /cart/item/{variantId}
    tracker.expectStatus(
      "DELETE /cart/item/{variantId}",
      "auth",
      await request(app).delete(`/cart/item/${variantId}`),
      401,
    );
    tracker.expectStatus(
      "DELETE /cart/item/{variantId}",
      "validation",
      await request(app)
        .delete("/cart/item/bad-id")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /cart/item/{variantId}",
      "success",
      await request(app)
        .delete(`/cart/item/${variantId}`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // DELETE /cart
    tracker.expectStatus("DELETE /cart", "auth", await request(app).delete("/cart"), 401);
    tracker.expectStatus(
      "DELETE /cart",
      "success",
      await request(app).delete("/cart").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /wishlist (guest + authenticated)
    tracker.expectStatus("GET /wishlist", "auth", await request(app).get("/wishlist"), 401);
    tracker.expectStatus(
      "GET /wishlist",
      "success",
      await request(app).get("/wishlist").set("x-guest-session", guestToken),
      200,
    );
    tracker.expectStatus(
      "GET /wishlist",
      "success",
      await request(app).get("/wishlist").set("Authorization", buyer.authHeader),
      200,
    );

    // POST /wishlist/item
    tracker.expectStatus(
      "POST /wishlist/item",
      "auth",
      await request(app).post("/wishlist/item").send({ variantId }),
      401,
    );
    tracker.expectStatus(
      "POST /wishlist/item",
      "validation",
      await request(app)
        .post("/wishlist/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId: "bad-id" }),
      400,
    );
    tracker.expectStatus(
      "POST /wishlist/item",
      "failure",
      await request(app)
        .post("/wishlist/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId: MISSING_ID }),
      404,
    );
    tracker.expectStatus(
      "POST /wishlist/item",
      "success",
      await request(app)
        .post("/wishlist/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId }),
      200,
    );

    // DELETE /wishlist/item/{variantId}
    tracker.expectStatus(
      "DELETE /wishlist/item/{variantId}",
      "auth",
      await request(app).delete(`/wishlist/item/${variantId}`),
      401,
    );
    tracker.expectStatus(
      "DELETE /wishlist/item/{variantId}",
      "validation",
      await request(app)
        .delete("/wishlist/item/bad-id")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /wishlist/item/{variantId}",
      "success",
      await request(app)
        .delete(`/wishlist/item/${variantId}`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // DELETE /wishlist
    tracker.expectStatus(
      "DELETE /wishlist",
      "auth",
      await request(app).delete("/wishlist"),
      401,
    );
    tracker.expectStatus(
      "DELETE /wishlist",
      "success",
      await request(app).delete("/wishlist").set("Authorization", buyer.authHeader),
      200,
    );
  });

  it("covers all Notification & Push Subscription routes", async () => {
    const buyer = await createTestUser({ role: Role.USER });
    const other = await createTestUser({ role: Role.USER });

    const n1 = await Notification.create({
      recipientId: buyer.user._id,
      title: "N1",
      message: "Hello 1",
      type: "order_created",
      entityType: "order",
      entityId: new mongoose.Types.ObjectId(),
      isRead: false,
    } as any);
    await Notification.create({
      recipientId: buyer.user._id,
      title: "N2",
      message: "Hello 2",
      type: "order_ready",
      entityType: "order",
      entityId: new mongoose.Types.ObjectId(),
      isRead: false,
    } as any);

    // GET /notifications
    tracker.expectStatus("GET /notifications", "auth", await request(app).get("/notifications"), 401);
    tracker.expectStatus(
      "GET /notifications",
      "failure",
      await request(app).get("/notifications?cursor=invalid!!!").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /notifications",
      "success",
      await request(app).get("/notifications").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /notifications/unread
    tracker.expectStatus(
      "GET /notifications/unread",
      "auth",
      await request(app).get("/notifications/unread"),
      401,
    );
    tracker.expectStatus(
      "GET /notifications/unread",
      "failure",
      await request(app).get("/notifications/unread?cursor=bad").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /notifications/unread",
      "success",
      await request(app).get("/notifications/unread").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /notifications/unread-count
    tracker.expectStatus(
      "GET /notifications/unread-count",
      "auth",
      await request(app).get("/notifications/unread-count"),
      401,
    );
    tracker.expectStatus(
      "GET /notifications/unread-count",
      "success",
      await request(app).get("/notifications/unread-count").set("Authorization", buyer.authHeader),
      200,
    );

    // PATCH /notifications/{id}/read
    tracker.expectStatus(
      "PATCH /notifications/{id}/read",
      "auth",
      await request(app).patch(`/notifications/${n1._id}/read`),
      401,
    );
    tracker.expectStatus(
      "PATCH /notifications/{id}/read",
      "validation",
      await request(app)
        .patch("/notifications/bad-id/read")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /notifications/{id}/read",
      "failure",
      await request(app)
        .patch(`/notifications/${n1._id}/read`)
        .set("Authorization", other.authHeader),
      404,
    );
    tracker.expectStatus(
      "PATCH /notifications/{id}/read",
      "success",
      await request(app)
        .patch(`/notifications/${n1._id}/read`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // PATCH /notifications/read-all
    tracker.expectStatus(
      "PATCH /notifications/read-all",
      "auth",
      await request(app).patch("/notifications/read-all"),
      401,
    );
    tracker.expectStatus(
      "PATCH /notifications/read-all",
      "success",
      await request(app).patch("/notifications/read-all").set("Authorization", buyer.authHeader),
      200,
    );

    // DELETE /notifications/{id}
    tracker.expectStatus(
      "DELETE /notifications/{id}",
      "auth",
      await request(app).delete(`/notifications/${n1._id}`),
      401,
    );
    tracker.expectStatus(
      "DELETE /notifications/{id}",
      "validation",
      await request(app)
        .delete("/notifications/bad-id")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /notifications/{id}",
      "failure",
      await request(app)
        .delete(`/notifications/${MISSING_ID}`)
        .set("Authorization", buyer.authHeader),
      404,
    );
    tracker.expectStatus(
      "DELETE /notifications/{id}",
      "success",
      await request(app)
        .delete(`/notifications/${n1._id}`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // POST /notifications/push-subscriptions
    tracker.expectStatus(
      "POST /notifications/push-subscriptions",
      "auth",
      await request(app).post("/notifications/push-subscriptions").send({}),
      401,
    );
    tracker.expectStatus(
      "POST /notifications/push-subscriptions",
      "validation",
      await request(app)
        .post("/notifications/push-subscriptions")
        .set("Authorization", buyer.authHeader)
        .send({ endpoint: "ftp://bad", keys: { p256dh: "1", auth: "1" } }),
      400,
    );
    const subRes = await request(app)
      .post("/notifications/push-subscriptions")
      .set("Authorization", buyer.authHeader)
      .send({
        endpoint: "https://fcm.googleapis.com/fcm/send/example-sub-token-12345",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      });
    tracker.expectStatus("POST /notifications/push-subscriptions", "success", subRes, 201);
    const subId = String(subRes.body.data._id);

    // GET /notifications/push-subscriptions
    tracker.expectStatus(
      "GET /notifications/push-subscriptions",
      "auth",
      await request(app).get("/notifications/push-subscriptions"),
      401,
    );
    tracker.expectStatus(
      "GET /notifications/push-subscriptions",
      "success",
      await request(app)
        .get("/notifications/push-subscriptions")
        .set("Authorization", buyer.authHeader),
      200,
    );

    // DELETE /notifications/push-subscriptions/{id}
    tracker.expectStatus(
      "DELETE /notifications/push-subscriptions/{id}",
      "auth",
      await request(app).delete(`/notifications/push-subscriptions/${subId}`),
      401,
    );
    tracker.expectStatus(
      "DELETE /notifications/push-subscriptions/{id}",
      "validation",
      await request(app)
        .delete("/notifications/push-subscriptions/bad-id")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /notifications/push-subscriptions/{id}",
      "failure",
      await request(app)
        .delete(`/notifications/push-subscriptions/${subId}`)
        .set("Authorization", other.authHeader),
      404,
    );
    tracker.expectStatus(
      "DELETE /notifications/push-subscriptions/{id}",
      "success",
      await request(app)
        .delete(`/notifications/push-subscriptions/${subId}`)
        .set("Authorization", buyer.authHeader),
      200,
    );
  });
});
