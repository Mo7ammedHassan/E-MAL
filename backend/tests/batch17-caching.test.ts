import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import User, { Role } from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import cacheService from "../src/services/cache.service";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const seedMall = async () => {
  const admin = await createTestUser({ role: Role.ADMIN, name: "Admin" });
  const owner = await createTestUser({ role: Role.OWNER, name: "Owner" });
  const cat = await Category.create({ name: "Shoes", slug: "shoes" });
  const store = await Store.create({
    name: "Nile Steps",
    ownerId: owner.user._id,
    categoryId: cat._id,
    floor: "1",
    isActive: true,
    deletedAt: null,
  } as any);
  const product = await Product.create({
    name: "Runner Pro",
    slug: "runner-pro",
    categoryId: cat._id,
    storeId: store._id,
    isActive: true,
    variants: [
      {
        sku: "RP-42",
        price: 900,
        stock: 15,
        trackInventory: true,
        isDefault: true,
        attributes: [{ name: "size", value: "42" }],
      },
    ],
  } as any);
  return { admin, owner, cat, store, product };
};

describe("Batch 17 — Caching layer, auth lookup cache, and HTTP cache headers", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("achieves >80% cache hit rate on repeated catalog/store/category reads and invalidates immediately on writes", async () => {
    const { admin, owner, cat, store, product } = await seedMall();
    cacheService.resetMetrics();

    for (let i = 0; i < 10; i++) {
      expect((await request(app).get("/categories")).status).toBe(200);
      expect((await request(app).get("/store")).status).toBe(200);
      expect((await request(app).get("/products")).status).toBe(200);
    }

    const metrics = cacheService.getMetrics();
    expect(metrics.backend).toBe("memory");
    expect(metrics.hits).toBeGreaterThanOrEqual(27);
    expect(metrics.hitRate).toBeGreaterThanOrEqual(0.8);

    // Category mutation invalidates immediately.
    const catPatch = await request(app)
      .patch(`/categories/${cat._id}`)
      .set("Authorization", admin.authHeader)
      .send({ name: "Footwear" });
    expect(catPatch.status).toBe(200);
    const catListAfter = await request(app).get("/categories");
    expect(catListAfter.body.data.categories[0].name).toBe("Footwear");

    // Store mutation invalidates immediately.
    const storePatch = await request(app)
      .patch(`/store/${store._id}/manage/settings`)
      .set("Authorization", owner.authHeader)
      .send({ floor: "3" });
    expect(storePatch.status).toBe(200);
    const storeAfter = await request(app).get(`/store/${store._id}`);
    expect(storeAfter.body.data.store.floor).toBe("3");

    // Product mutation invalidates immediately.
    const prodPatch = await request(app)
      .patch(`/store/${store._id}/manage/products/${product._id}`)
      .set("Authorization", owner.authHeader)
      .send({ name: "Runner Ultra" });
    expect(prodPatch.status).toBe(200);
    const prodListAfter = await request(app).get("/products");
    expect(prodListAfter.body.data.products[0].name).toBe("Runner Ultra");

    // Store dashboard caches repeat reads and invalidates when a new product is added.
    const dash1 = await request(app)
      .get(`/store/${store._id}/manage/dashboard`)
      .set("Authorization", owner.authHeader);
    expect(dash1.status).toBe(200);
    expect(dash1.body.data.totalProducts).toBe(1);

    const newProd = await request(app)
      .post(`/store/${store._id}/manage/products`)
      .set("Authorization", owner.authHeader)
      .send({
        name: "Sandal Classic",
        categoryId: String(cat._id),
        variants: [{ sku: "SC-40", price: 300, stock: 5, isDefault: true }],
      });
    expect(newProd.status).toBe(201);

    const dash2 = await request(app)
      .get(`/store/${store._id}/manage/dashboard`)
      .set("Authorization", owner.authHeader);
    expect(dash2.status).toBe(200);
    expect(dash2.body.data.totalProducts).toBe(2);
  });

  it("caches auth user lookup and evicts immediately on deactivation, password change, and role promotion", async () => {
    const { admin, cat } = await seedMall();
    const user = await createTestUser({ role: Role.USER, password: "Password@1" });
    cacheService.resetMetrics();

    for (let i = 0; i < 6; i++) {
      const res = await request(app)
        .get("/cart")
        .set("Authorization", user.authHeader);
      expect(res.status).toBe(200);
    }

    const afterHits = cacheService.getMetrics();
    expect(afterHits.hits).toBe(5);
    expect(afterHits.misses).toBe(1);

    // Direct DB deactivation by _id evicts auth cache via post-updateOne hook.
    await User.updateOne({ _id: user.user._id }, { $set: { isActive: false } });
    const rejectedAfterDeact = await request(app)
      .get("/cart")
      .set("Authorization", user.authHeader);
    expect(rejectedAfterDeact.status).toBe(401);

    // Direct DB deactivation by email (non-_id filter) also evicts auth cache.
    const emailUser = await createTestUser({ role: Role.USER, password: "Password@1" });
    expect(
      (await request(app).get("/cart").set("Authorization", emailUser.authHeader)).status,
    ).toBe(200);
    await User.updateOne({ email: emailUser.user.email }, { $set: { isActive: false } });
    expect(
      (await request(app).get("/cart").set("Authorization", emailUser.authHeader)).status,
    ).toBe(401);

    // Password change evicts old token immediately.
    const pwUser = await createTestUser({ role: Role.USER, password: "Password@1" });
    expect(
      (await request(app).get("/cart").set("Authorization", pwUser.authHeader)).status,
    ).toBe(200);
    const chgRes = await request(app)
      .post("/user/change-password")
      .set("Authorization", pwUser.authHeader)
      .send({
        oldPassword: "Password@1",
        newPassword: "Password@2",
        confirmNewPassword: "Password@2",
      });
    expect(chgRes.status).toBe(200);
    expect(
      (await request(app).get("/cart").set("Authorization", pwUser.authHeader)).status,
    ).toBe(401);
    expect(
      (await request(app).get("/cart").set("Authorization", `Bearer ${chgRes.body.token}`)).status,
    ).toBe(200);

    // Promote a cached USER -> OWNER via POST /store and verify immediate access.
    const futureOwner = await createTestUser({ role: Role.USER });
    expect(
      (
        await request(app)
          .get("/store/my-store")
          .set("Authorization", futureOwner.authHeader)
      ).status,
    ).toBe(403);

    const createdStore = await request(app)
      .post("/store")
      .set("Authorization", admin.authHeader)
      .send({
        name: "Promoted Shop",
        email: futureOwner.user.email,
        categoryId: String(cat._id),
      });
    expect(createdStore.status).toBe(201);

    const myStoreNow = await request(app)
      .get("/store/my-store")
      .set("Authorization", futureOwner.authHeader);
    expect(myStoreNow.status).toBe(200);
  });

  it("emits Cache-Control and ETag with 304 support on public GETs and never on private or error responses", async () => {
    const { admin } = await seedMall();

    const first = await request(app).get("/categories");
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toContain("public");
    expect(first.headers["cache-control"]).toContain("max-age=120");
    expect(first.headers["etag"]).toBeTruthy();

    const second = await request(app)
      .get("/categories")
      .set("If-None-Match", first.headers["etag"]);
    expect(second.status).toBe(304);
    expect(second.headers["cache-control"]).toContain("public");
    expect(String(second.headers["vary"] || "")).toContain("Accept-Encoding");

    const productsRes = await request(app).get("/products");
    expect(productsRes.status).toBe(200);
    expect(productsRes.headers["cache-control"]).toContain("public");
    expect(productsRes.headers["cache-control"]).toContain("max-age=60");

    // 404 error MUST NOT be publicly cached.
    const errRes = await request(app).get("/products/does-not-exist-999");
    expect(errRes.status).toBe(404);
    expect(errRes.headers["cache-control"]).toBe("no-store");

    // Private/admin routes MUST NOT emit public Cache-Control.
    const adminStores = await request(app)
      .get("/store/admin")
      .set("Authorization", admin.authHeader);
    expect(adminStores.status).toBe(200);
    expect(String(adminStores.headers["cache-control"] || "")).not.toContain(
      "public",
    );

    const cartRes = await request(app)
      .get("/cart")
      .set("Authorization", admin.authHeader);
    expect(cartRes.status).toBe(200);
    expect(String(cartRes.headers["cache-control"] || "")).not.toContain(
      "public",
    );
  });
});
