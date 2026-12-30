import mongoose from "mongoose";
import { afterAll, beforeEach, describe, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import { createCoverageTracker } from "./helpers/route-coverage";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const MISSING_ID = new mongoose.Types.ObjectId().toHexString();

describe("API Coverage — Categories (7), Products (2), Addresses (7) = 16 ops", () => {
  const tracker = createCoverageTracker(["Categories", "Products", "Addresses"]);

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
    tracker.assertCovered();
  });

  it("covers all Category CRUD, usage, and replace routes", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const user = await createTestUser({ role: Role.USER });
    const owner = await createTestUser({ role: Role.OWNER });

    // POST /categories
    tracker.expectStatus(
      "POST /categories",
      "auth",
      await request(app).post("/categories").send({ name: "NoAuth" }),
      401,
    );
    tracker.expectStatus(
      "POST /categories",
      "auth",
      await request(app)
        .post("/categories")
        .set("Authorization", user.authHeader)
        .send({ name: "Forbidden" }),
      403,
    );
    tracker.expectStatus(
      "POST /categories",
      "validation",
      await request(app)
        .post("/categories")
        .set("Authorization", admin.authHeader)
        .send({ name: "", commissionRate: 2 }),
      400,
    );
    const catARes = await request(app)
      .post("/categories")
      .set("Authorization", admin.authHeader)
      .send({ name: "Electronics", commissionRate: 0.12 });
    tracker.expectStatus("POST /categories", "success", catARes, 201);
    const catAId = String(catARes.body.data.category._id);

    const catBRes = await request(app)
      .post("/categories")
      .set("Authorization", admin.authHeader)
      .send({ name: "Gadgets" });
    tracker.expectStatus("POST /categories", "success", catBRes, 201);
    const catBId = String(catBRes.body.data.category._id);

    tracker.expectStatus(
      "POST /categories",
      "failure",
      await request(app)
        .post("/categories")
        .set("Authorization", admin.authHeader)
        .send({ name: "Electronics" }),
      409,
    );

    // GET /categories
    tracker.expectStatus("GET /categories", "success", await request(app).get("/categories"), 200);
    tracker.expectStatus(
      "GET /categories",
      "validation",
      await request(app).get("/categories?limit=999"),
      400,
    );

    // GET /categories/{id}
    tracker.expectStatus(
      "GET /categories/{id}",
      "validation",
      await request(app).get("/categories/bad-id"),
      400,
    );
    tracker.expectStatus(
      "GET /categories/{id}",
      "failure",
      await request(app).get(`/categories/${MISSING_ID}`),
      404,
    );
    tracker.expectStatus(
      "GET /categories/{id}",
      "success",
      await request(app).get(`/categories/${catAId}`),
      200,
    );

    // PATCH /categories/{id}
    tracker.expectStatus(
      "PATCH /categories/{id}",
      "auth",
      await request(app)
        .patch(`/categories/${catAId}`)
        .set("Authorization", user.authHeader)
        .send({ name: "Hack" }),
      403,
    );
    tracker.expectStatus(
      "PATCH /categories/{id}",
      "validation",
      await request(app)
        .patch("/categories/bad-id")
        .set("Authorization", admin.authHeader)
        .send({ name: "X" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /categories/{id}",
      "failure",
      await request(app)
        .patch(`/categories/${MISSING_ID}`)
        .set("Authorization", admin.authHeader)
        .send({ name: "Missing" }),
      404,
    );
    tracker.expectStatus(
      "PATCH /categories/{id}",
      "success",
      await request(app)
        .patch(`/categories/${catAId}`)
        .set("Authorization", admin.authHeader)
        .send({ name: "Electronics Updated", commissionRate: 0.15 }),
      200,
    );

    // Attach a store + product to catA so usage/delete conflict/replace work cleanly
    const store = await Store.create({
      name: "Cat Store",
      ownerId: owner.user._id,
      categoryId: catAId,
      isActive: true,
    } as any);
    await Product.create({
      name: "Cat Phone",
      slug: "cat-phone",
      categoryId: catAId,
      categoryIds: [catAId],
      storeId: store._id,
      isActive: true,
      variants: [
        { sku: "CP-1", price: 1000, stock: 5, trackInventory: true, isDefault: true, attributes: [] },
      ],
    } as any);

    // GET /categories/{id}/usage
    tracker.expectStatus(
      "GET /categories/{id}/usage",
      "auth",
      await request(app)
        .get(`/categories/${catAId}/usage`)
        .set("Authorization", user.authHeader),
      403,
    );
    tracker.expectStatus(
      "GET /categories/{id}/usage",
      "validation",
      await request(app)
        .get("/categories/bad-id/usage")
        .set("Authorization", admin.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /categories/{id}/usage",
      "failure",
      await request(app)
        .get(`/categories/${MISSING_ID}/usage`)
        .set("Authorization", admin.authHeader),
      404,
    );
    tracker.expectStatus(
      "GET /categories/{id}/usage",
      "success",
      await request(app)
        .get(`/categories/${catAId}/usage`)
        .set("Authorization", admin.authHeader),
      200,
    );

    // DELETE /categories/{id} — in-use category should fail before replacement
    tracker.expectStatus(
      "DELETE /categories/{id}",
      "auth",
      await request(app)
        .delete(`/categories/${catAId}`)
        .set("Authorization", user.authHeader),
      403,
    );
    tracker.expectStatus(
      "DELETE /categories/{id}",
      "validation",
      await request(app)
        .delete("/categories/bad-id")
        .set("Authorization", admin.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /categories/{id}",
      "failure",
      await request(app)
        .delete(`/categories/${catAId}`)
        .set("Authorization", admin.authHeader),
      400,
    );

    // POST /categories/{id}/replace
    tracker.expectStatus(
      "POST /categories/{id}/replace",
      "auth",
      await request(app)
        .post(`/categories/${catAId}/replace`)
        .set("Authorization", user.authHeader)
        .send({ replacementCategoryId: catBId }),
      403,
    );
    tracker.expectStatus(
      "POST /categories/{id}/replace",
      "validation",
      await request(app)
        .post(`/categories/${catAId}/replace`)
        .set("Authorization", admin.authHeader)
        .send({ replacementCategoryId: "bad-id" }),
      400,
    );
    tracker.expectStatus(
      "POST /categories/{id}/replace",
      "failure",
      await request(app)
        .post(`/categories/${catAId}/replace`)
        .set("Authorization", admin.authHeader)
        .send({ replacementCategoryId: catAId }),
      400,
    );
    tracker.expectStatus(
      "POST /categories/{id}/replace",
      "success",
      await request(app)
        .post(`/categories/${catAId}/replace`)
        .set("Authorization", admin.authHeader)
        .send({ replacementCategoryId: catBId, reason: "Consolidate" }),
      200,
    );

    // replaceCategory already deleted catA; create an unused category catC to verify DELETE success.
    const catCRes = await request(app)
      .post("/categories")
      .set("Authorization", admin.authHeader)
      .send({ name: "Temporary Category" });
    const catCId = String(catCRes.body.data.category._id);
    tracker.expectStatus(
      "DELETE /categories/{id}",
      "success",
      await request(app)
        .delete(`/categories/${catCId}`)
        .set("Authorization", admin.authHeader),
      200,
    );
  });

  it("covers public Products routes", async () => {
    const owner = await createTestUser({ role: Role.OWNER });
    const catRes = await request(app)
      .post("/categories")
      .set("Authorization", (await createTestUser({ role: Role.ADMIN })).authHeader)
      .send({ name: "Audio" });
    const catId = String(catRes.body.data.category._id);
    const store = await Store.create({
      name: "Audio Store",
      ownerId: owner.user._id,
      categoryId: catId,
      isActive: true,
    } as any);
    await Product.create({
      name: "Wireless Headset",
      slug: "wireless-headset",
      categoryId: catId,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "WH-BLK",
          price: 500,
          stock: 8,
          trackInventory: true,
          isDefault: true,
          attributes: [{ name: "color", value: "black" }],
        },
      ],
    } as any);

    tracker.expectStatus(
      "GET /products",
      "success",
      await request(app).get("/products?search=Headset&sort=price-asc&minPrice=100&maxPrice=1000"),
      200,
    );
    tracker.expectStatus(
      "GET /products",
      "failure",
      await request(app).get("/products?cursor=not-valid-cursor"),
      400,
    );

    tracker.expectStatus(
      "GET /products/{slug}",
      "success",
      await request(app).get(`/products/wireless-headset?storeId=${store._id}`),
      200,
    );
    tracker.expectStatus(
      "GET /products/{slug}",
      "validation",
      await request(app).get("/products/wireless-headset?storeId=bad-id"),
      400,
    );
    tracker.expectStatus(
      "GET /products/{slug}",
      "failure",
      await request(app).get("/products/does-not-exist-slug"),
      404,
    );
  });

  it("covers all Address routes including ownership isolation", async () => {
    const buyer = await createTestUser({ role: Role.USER });
    const other = await createTestUser({ role: Role.USER });

    // POST /addresses
    tracker.expectStatus(
      "POST /addresses",
      "auth",
      await request(app).post("/addresses").send({}),
      401,
    );
    tracker.expectStatus(
      "POST /addresses",
      "validation",
      await request(app)
        .post("/addresses")
        .set("Authorization", buyer.authHeader)
        .send({ street: "", city: "", distanceMark: "", phone: "123" }),
      400,
    );
    const addr1Res = await request(app)
      .post("/addresses")
      .set("Authorization", buyer.authHeader)
      .send({
        street: "10 Nile St",
        city: "Cairo",
        distanceMark: "Bridge",
        phone: "01011223344",
        isDefault: true,
      });
    tracker.expectStatus("POST /addresses", "success", addr1Res, 201);
    const addr1Id = String(addr1Res.body.data.address._id);

    const addr2Res = await request(app)
      .post("/addresses")
      .set("Authorization", buyer.authHeader)
      .send({
        street: "22 Zamalek St",
        city: "Cairo",
        distanceMark: "Tower",
        phone: "01111223344",
      });
    const addr2Id = String(addr2Res.body.data.address._id);

    // GET /addresses
    tracker.expectStatus("GET /addresses", "auth", await request(app).get("/addresses"), 401);
    tracker.expectStatus(
      "GET /addresses",
      "success",
      await request(app).get("/addresses").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /addresses/default
    tracker.expectStatus(
      "GET /addresses/default",
      "auth",
      await request(app).get("/addresses/default"),
      401,
    );
    tracker.expectStatus(
      "GET /addresses/default",
      "failure",
      await request(app).get("/addresses/default").set("Authorization", other.authHeader),
      404,
    );
    tracker.expectStatus(
      "GET /addresses/default",
      "success",
      await request(app).get("/addresses/default").set("Authorization", buyer.authHeader),
      200,
    );

    // GET /addresses/{id}
    tracker.expectStatus(
      "GET /addresses/{id}",
      "auth",
      await request(app).get(`/addresses/${addr1Id}`),
      401,
    );
    tracker.expectStatus(
      "GET /addresses/{id}",
      "validation",
      await request(app).get("/addresses/bad-id").set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "GET /addresses/{id}",
      "failure",
      await request(app).get(`/addresses/${addr1Id}`).set("Authorization", other.authHeader),
      404,
    );
    tracker.expectStatus(
      "GET /addresses/{id}",
      "success",
      await request(app).get(`/addresses/${addr1Id}`).set("Authorization", buyer.authHeader),
      200,
    );

    // PATCH /addresses/{id}
    tracker.expectStatus(
      "PATCH /addresses/{id}",
      "auth",
      await request(app).patch(`/addresses/${addr1Id}`).send({ city: "Giza" }),
      401,
    );
    tracker.expectStatus(
      "PATCH /addresses/{id}",
      "validation",
      await request(app)
        .patch(`/addresses/${addr1Id}`)
        .set("Authorization", buyer.authHeader)
        .send({}),
      400,
    );
    tracker.expectStatus(
      "PATCH /addresses/{id}",
      "failure",
      await request(app)
        .patch(`/addresses/${addr1Id}`)
        .set("Authorization", other.authHeader)
        .send({ city: "Alex" }),
      404,
    );
    tracker.expectStatus(
      "PATCH /addresses/{id}",
      "success",
      await request(app)
        .patch(`/addresses/${addr1Id}`)
        .set("Authorization", buyer.authHeader)
        .send({ city: "Giza" }),
      200,
    );

    // PATCH /addresses/{id}/default
    tracker.expectStatus(
      "PATCH /addresses/{id}/default",
      "auth",
      await request(app).patch(`/addresses/${addr2Id}/default`),
      401,
    );
    tracker.expectStatus(
      "PATCH /addresses/{id}/default",
      "validation",
      await request(app)
        .patch("/addresses/bad-id/default")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "PATCH /addresses/{id}/default",
      "failure",
      await request(app)
        .patch(`/addresses/${MISSING_ID}/default`)
        .set("Authorization", buyer.authHeader),
      404,
    );
    tracker.expectStatus(
      "PATCH /addresses/{id}/default",
      "success",
      await request(app)
        .patch(`/addresses/${addr2Id}/default`)
        .set("Authorization", buyer.authHeader),
      200,
    );

    // DELETE /addresses/{id}
    tracker.expectStatus(
      "DELETE /addresses/{id}",
      "auth",
      await request(app).delete(`/addresses/${addr2Id}`),
      401,
    );
    tracker.expectStatus(
      "DELETE /addresses/{id}",
      "validation",
      await request(app)
        .delete("/addresses/bad-id")
        .set("Authorization", buyer.authHeader),
      400,
    );
    tracker.expectStatus(
      "DELETE /addresses/{id}",
      "failure",
      await request(app)
        .delete(`/addresses/${addr2Id}`)
        .set("Authorization", other.authHeader),
      404,
    );
    tracker.expectStatus(
      "DELETE /addresses/{id}",
      "success",
      await request(app)
        .delete(`/addresses/${addr2Id}`)
        .set("Authorization", buyer.authHeader),
      200,
    );
  });
});
