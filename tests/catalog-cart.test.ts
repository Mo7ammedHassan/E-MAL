import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import User, { Role } from "../src/apis/auth/models/user.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Cart from "../src/apis/cart/models/cart.model";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

describe("Store, Products, Categories & Cart", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("enforces admin/owner RBAC, blocks self-activation & commissionRate edits, and filters by floor", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const ownerA = await createTestUser({ role: Role.USER });
    const ownerB = await createTestUser({ role: Role.OWNER });

    const cat = await Category.create({ name: "Electronics", slug: "electronics" });

    // Admin creates store (promotes ownerA to OWNER)
    const createRes = await request(app)
      .post("/store")
      .set("Authorization", admin.authHeader)
      .send({
        name: "Alpha Electronics",
        email: ownerA.user.email,
        categoryId: String(cat._id),
        floor: "Floor 2",
      });
    expect(createRes.status).toBe(201);
    const storeId = createRes.body.data.store.storeId;

    // Verify ownerA was actually promoted to Role.OWNER and log in as ownerA
    const promotedOwner = await User.findById(ownerA.user._id).lean();
    expect(promotedOwner!.role).toBe(Role.OWNER);
    const ownerALoginRes = await request(app).post("/auth/login").send({
      email: ownerA.user.email,
      password: ownerA.password,
    });
    expect(ownerALoginRes.status).toBe(200);
    const ownerAAuthHeader = `Bearer ${ownerALoginRes.body.token}`;

    // Owner A cannot self-activate
    const selfActivate = await request(app)
      .patch(`/store/${storeId}/manage/settings`)
      .set("Authorization", ownerAAuthHeader)
      .send({ isActive: true });
    expect(selfActivate.status).toBe(403);

    // Owner A cannot change commissionRate
    const selfComm = await request(app)
      .patch(`/store/${storeId}/manage/settings`)
      .set("Authorization", ownerAAuthHeader)
      .send({ commissionRate: 0.01 });
    expect(selfComm.status).toBe(403);

    // Owner B cannot mutate Store A
    const crossOwner = await request(app)
      .patch(`/store/${storeId}/manage/settings`)
      .set("Authorization", ownerB.authHeader)
      .send({ name: "Hacked Name" });
    expect(crossOwner.status).toBe(403);

    // Admin activates store and lists /store/admin
    const activateRes = await request(app)
      .patch(`/store/${storeId}/manage/settings`)
      .set("Authorization", admin.authHeader)
      .send({ isActive: true });
    expect(activateRes.status).toBe(200);

    const adminList = await request(app)
      .get("/store/admin?page=1&limit=10")
      .set("Authorization", admin.authHeader);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.total).toBe(1);

    // Public ?floor= filter returns only matching floor and strips commissionRate
    const floorMatch = await request(app).get("/store?floor=Floor%202");
    expect(floorMatch.status).toBe(200);
    expect(floorMatch.body.data.stores.length).toBe(1);
    expect(floorMatch.body.data.stores[0].floor).toBe("Floor 2");
    expect("commissionRate" in floorMatch.body.data.stores[0]).toBe(false);

    const floorMiss = await request(app).get("/store?floor=Floor%209");
    expect(floorMiss.status).toBe(200);
    expect(floorMiss.body.data.stores.length).toBe(0);
  });

  it("protects in-use categories, cascades store soft-delete, prices active sales, and allows decreasing inactive cart items", async () => {
    const admin = await createTestUser({ role: Role.ADMIN });
    const owner = await createTestUser({ role: Role.OWNER });
    const buyer = await createTestUser({ role: Role.USER });

    const cat = await Category.create({ name: "Apparel", slug: "apparel" });
    const store = await Store.create({
      name: "Cotton Hub",
      ownerId: owner.user._id,
      categoryId: cat._id,
      isActive: true,
      floor: "Floor 1",
    } as any);

    const now = Date.now();
    const product = await Product.create({
      name: "Cotton Tee",
      slug: "cotton-tee",
      categoryId: cat._id,
      storeId: store._id,
      isActive: true,
      variants: [
        {
          sku: "CT-BLK-L",
          price: 500,
          salePrice: 400,
          saleStartAt: new Date(now - 3600_000),
          saleEndAt: new Date(now + 3600_000),
          stock: 3,
          trackInventory: true,
          isDefault: true,
          attributes: [],
        },
      ],
    } as any);
    const variantId = String(product.variants[0]._id);

    // Category deletion blocked while in use
    const delCat = await request(app)
      .delete(`/categories/${String(cat._id)}`)
      .set("Authorization", admin.authHeader);
    expect(delCat.status).toBe(400);

    // Soft stock check rejects adding more than stock
    const overAdd = await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId, quantity: 4 });
    expect(overAdd.status).toBe(409);

    // Valid add + cart pricing reflects active salePrice (400 * 2 = 800)
    const addOk = await request(app)
      .post("/cart/item")
      .set("Authorization", buyer.authHeader)
      .send({ variantId, quantity: 2 });
    expect(addOk.status).toBe(200);

    const cartRes = await request(app)
      .get("/cart")
      .set("Authorization", buyer.authHeader);
    expect(cartRes.status).toBe(200);
    expect(cartRes.body.data.totalPrice).toBe(800);
    expect(cartRes.body.data.items[0].store.floor).toBe("Floor 1");

    // Deactivate product -> buyer can still decrease stale cart item
    await Product.updateOne({ _id: product._id }, { $set: { isActive: false } });
    const decRes = await request(app)
      .patch(`/cart/item/${variantId}/decrease`)
      .set("Authorization", buyer.authHeader)
      .send({ quantity: 1 });
    expect(decRes.status).toBe(200);

    // Re-activate product, then admin soft-deletes store -> cascades to products & carts
    await Product.updateOne({ _id: product._id }, { $set: { isActive: true } });
    const delStore = await request(app)
      .delete(`/store/${String(store._id)}/manage/delete`)
      .set("Authorization", admin.authHeader);
    expect(delStore.status).toBe(200);

    const prodAfter = await Product.findById(product._id).lean();
    expect(prodAfter!.isActive).toBe(false);
    const cartAfter = (await Cart.findOne({ userId: buyer.user._id } as any).lean()) as any;
    expect(cartAfter.items.length).toBe(0);
  });
});
