import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import Address from "../src/apis/address/model/address.model";
import Category from "../src/apis/category/models/category.model";
import Store from "../src/apis/store/models/store.model";
import { Product } from "../src/apis/products-and-variants/model/products-and-variants.model";
import Notification from "../src/apis/notifications/model/notification.model";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const seedWorkspaceScenario = async () => {
  const ownerA = await createTestUser({ role: Role.OWNER, name: "Owner A" });
  const ownerB = await createTestUser({ role: Role.OWNER, name: "Owner B" });
  const rider = await createTestUser({ role: Role.FULFILLMENT, name: "Rider 1" });
  const admin = await createTestUser({ role: Role.ADMIN, name: "Admin 1" });
  const buyer = await createTestUser({ role: Role.USER, name: "Buyer 1" });

  const cat = await Category.create({ name: "Fashion", slug: "fashion" });
  const storeA = await Store.create({
    name: "Store A",
    ownerId: ownerA.user._id,
    categoryId: cat._id,
    isActive: true,
    floor: "1",
  } as any);
  const storeB = await Store.create({
    name: "Store B",
    ownerId: ownerB.user._id,
    categoryId: cat._id,
    isActive: true,
    floor: "2",
  } as any);

  const prodA = await Product.create({
    name: "Shirt A",
    slug: "shirt-a",
    categoryId: cat._id,
    storeId: storeA._id,
    isActive: true,
    variants: [
      {
        sku: "SA-1",
        price: 200,
        stock: 20,
        trackInventory: true,
        isDefault: true,
        attributes: [],
      },
    ],
  } as any);

  const prodB = await Product.create({
    name: "Jacket B",
    slug: "jacket-b",
    categoryId: cat._id,
    storeId: storeB._id,
    isActive: true,
    variants: [
      {
        sku: "JB-1",
        price: 300,
        stock: 20,
        trackInventory: true,
        isDefault: true,
        attributes: [],
      },
    ],
  } as any);

  const address = await Address.create({
    userId: buyer.user._id,
    street: "12 Zamalek St",
    city: "Cairo",
    distanceMark: "Near Club",
    phone: buyer.user.phoneNumber,
    isDefault: true,
  } as any);

  const placeOrder = async (items: Array<{ variantId: any; quantity: number }>) => {
    for (const item of items) {
      const addRes = await request(app)
        .post("/cart/item")
        .set("Authorization", buyer.authHeader)
        .send({ variantId: String(item.variantId), quantity: item.quantity });
      expect(addRes.status).toBe(200);
    }
    const orderRes = await request(app)
      .post("/orders")
      .set("Authorization", buyer.authHeader)
      .send({ addressId: String(address._id), paymentMethod: "cod" });
    expect(orderRes.status).toBe(201);
    return orderRes.body.data.order;
  };

  return {
    ownerA,
    ownerB,
    rider,
    admin,
    buyer,
    storeA,
    storeB,
    prodA,
    prodB,
    placeOrder,
  };
};

describe("Batch 15B — Store Owner Order Workspace", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("isolates multi-store views, tracks per-store rider handover, enforces guards, and matches $facet counts", async () => {
    const {
      ownerA,
      ownerB,
      rider,
      admin,
      buyer,
      storeA,
      storeB,
      prodA,
      prodB,
      placeOrder,
    } = await seedWorkspaceScenario();

    // Order 1: multi-store (Store A + Store B) -> will go through full handover lifecycle.
    const order1 = await placeOrder([
      { variantId: prodA.variants[0]._id, quantity: 1 },
      { variantId: prodB.variants[0]._id, quantity: 1 },
    ]);

    // Order 2: Store A only -> customer cancels while Store A is preparing.
    const order2 = await placeOrder([
      { variantId: prodA.variants[0]._id, quantity: 1 },
    ]);
    await request(app)
      .patch(`/store/${storeA._id}/manage/orders/${order2._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "preparing" });
    const cancelRes = await request(app)
      .patch(`/orders/${order2._id}/cancel`)
      .set("Authorization", buyer.authHeader);
    expect(cancelRes.status).toBe(200);

    // Order 3: Store A only -> Store A rejects with missing reason -> waiting_customer.
    const order3 = await placeOrder([
      { variantId: prodA.variants[0]._id, quantity: 1 },
    ]);
    const rejectRes = await request(app)
      .patch(`/store/${storeA._id}/manage/orders/${order3._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "rejected", rejectionReason: "Out of fabric" });
    expect(rejectRes.status).toBe(200);

    // Store B marks Order 1 ready while Store A is still pending.
    await request(app)
      .patch(`/store/${storeB._id}/manage/orders/${order1._id}`)
      .set("Authorization", ownerB.authHeader)
      .send({ status: "ready" });

    // Store A MUST see Order 1 ONLY in ?view=new (NOT ready_for_pickup!).
    const aNew = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=new`)
      .set("Authorization", ownerA.authHeader);
    expect(aNew.status).toBe(200);
    expect(aNew.body.data.orders.map((o: any) => o._id)).toEqual([String(order1._id)]);
    expect(aNew.body.data.orders[0].storeViewStatus).toBe("new");

    const aReady0 = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=ready_for_pickup`)
      .set("Authorization", ownerA.authHeader);
    expect(aReady0.body.data.orders).toHaveLength(0);

    // Store B sees Order 1 in ready_for_pickup.
    const bReady = await request(app)
      .get(`/store/${storeB._id}/manage/orders?view=ready_for_pickup`)
      .set("Authorization", ownerB.authHeader);
    expect(bReady.body.data.orders.map((o: any) => o._id)).toEqual([String(order1._id)]);
    expect(bReady.body.data.orders[0].pickupState).toBe("none");

    // Cancelled order (order2) NEVER appears in new/in_progress/ready_for_pickup.
    const aInProg0 = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=in_progress`)
      .set("Authorization", ownerA.authHeader);
    expect(aInProg0.body.data.orders).toHaveLength(0);

    const aCancelled = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=cancelled`)
      .set("Authorization", ownerA.authHeader);
    expect(aCancelled.body.data.orders.map((o: any) => o._id)).toEqual([
      String(order2._id),
    ]);
    expect(aCancelled.body.data.orders[0].isCancelled).toBe(true);
    expect(aCancelled.body.data.orders[0].cancellationReason).toBe(
      "Cancelled by customer",
    );

    // Ensure non-owner cannot access Store A counts.
    const crossStoreCounts = await request(app)
      .get(`/store/${storeA._id}/manage/orders/counts`)
      .set("Authorization", ownerB.authHeader);
    expect(crossStoreCounts.status).toBe(403);

    // Store cannot update cancelled order.
    const blockedCancelledUpdate = await request(app)
      .patch(`/store/${storeA._id}/manage/orders/${order2._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "ready" });
    expect(blockedCancelledUpdate.status).toBe(409);

    // Waiting customer order (order3) is isolated from cancelled.
    const aWaiting = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=waiting_customer`)
      .set("Authorization", ownerA.authHeader);
    expect(aWaiting.body.data.orders.map((o: any) => o._id)).toEqual([
      String(order3._id),
    ]);
    expect(aWaiting.body.data.orders[0].isWaitingCustomer).toBe(true);
    expect(aWaiting.body.data.orders[0].isCancelled).toBe(false);

    // Issues combines waiting_customer + cancelled.
    const aIssues = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=issues`)
      .set("Authorization", ownerA.authHeader);
    expect(aIssues.body.data.orders).toHaveLength(2);

    // Invalid view returns 400.
    const invalidView = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=unfulfilled`)
      .set("Authorization", ownerA.authHeader);
    expect(invalidView.status).toBe(400);

    // Store A moves Order 1: pending -> preparing -> ready.
    await request(app)
      .patch(`/store/${storeA._id}/manage/orders/${order1._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "preparing" });
    const aInProg = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=in_progress`)
      .set("Authorization", ownerA.authHeader);
    expect(aInProg.body.data.orders).toHaveLength(1);

    await request(app)
      .patch(`/store/${storeA._id}/manage/orders/${order1._id}`)
      .set("Authorization", ownerA.authHeader)
      .send({ status: "ready" });

    // Rider assigns & starts collecting -> both stores show pickupState: "rider_assigned".
    const assignRes = await request(app)
      .patch(`/delivery/orders/${order1._id}/assign`)
      .set("Authorization", rider.authHeader)
      .send({});
    expect(assignRes.status).toBe(200);

    const collectRes = await request(app)
      .patch(`/delivery/orders/${order1._id}/collect`)
      .set("Authorization", rider.authHeader);
    expect(collectRes.status).toBe(200);

    const aReadyAssigned = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=ready_for_pickup`)
      .set("Authorization", ownerA.authHeader);
    expect(aReadyAssigned.body.data.orders).toHaveLength(1);
    expect(aReadyAssigned.body.data.orders[0].pickupState).toBe("rider_assigned");

    // Rider picks up Store A bag ONLY (idempotent on repeat; owner & wrong rider rejected).
    const otherRider = await createTestUser({ role: Role.FULFILLMENT, name: "Rider 2" });
    expect(
      (
        await request(app)
          .patch(`/delivery/orders/${order1._id}/stores/${storeA._id}/pickup`)
          .set("Authorization", ownerA.authHeader)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/delivery/orders/${order1._id}/stores/${storeA._id}/pickup`)
          .set("Authorization", otherRider.authHeader)
      ).status,
    ).toBe(403);

    const pickupA = await request(app)
      .patch(`/delivery/orders/${order1._id}/stores/${storeA._id}/pickup`)
      .set("Authorization", rider.authHeader);
    expect(pickupA.status).toBe(200);

    const pickupARepeat = await request(app)
      .patch(`/delivery/orders/${order1._id}/stores/${storeA._id}/pickup`)
      .set("Authorization", rider.authHeader);
    expect(pickupARepeat.status).toBe(200);

    // Store A moves immediately to completed (picked_up); Store B STILL in ready_for_pickup!
    const aCompleted = await request(app)
      .get(`/store/${storeA._id}/manage/orders?view=completed`)
      .set("Authorization", ownerA.authHeader);
    expect(aCompleted.body.data.orders).toHaveLength(1);
    const aOrder1 = aCompleted.body.data.orders[0];
    expect(aOrder1.storeViewStatus).toBe("completed");
    expect(aOrder1.pickupState).toBe("picked_up");
    expect(aOrder1.handedOverAt).toBeTruthy();

    // Verify strict data isolation for Store A.
    expect(aOrder1.stores).toHaveLength(1);
    expect(String(aOrder1.stores[0].storeId)).toBe(String(storeA._id));
    expect(aOrder1.stores[0].handedOverByRiderId).toBeUndefined();
    expect(aOrder1.orderStatus).toBeUndefined();
    expect(aOrder1.payment).toBeUndefined();
    expect(aOrder1.totals).toBeUndefined();
    expect(aOrder1.userId).toBeUndefined();
    expect(aOrder1.user).toBeUndefined();
    expect(aOrder1.buyerSnapshot).toBeUndefined();
    expect(aOrder1.delivery).toBeUndefined();
    expect(aOrder1.statusHistory).toBeUndefined();

    const bStillReady = await request(app)
      .get(`/store/${storeB._id}/manage/orders?view=ready_for_pickup`)
      .set("Authorization", ownerB.authHeader);
    expect(bStillReady.body.data.orders).toHaveLength(1);
    expect(bStillReady.body.data.orders[0].pickupState).toBe("rider_assigned");

    // Guards after Store A pickup: store update, customer cancel, and admin unassign all return 409.
    expect(
      (
        await request(app)
          .patch(`/store/${storeA._id}/manage/orders/${order1._id}`)
          .set("Authorization", ownerA.authHeader)
          .send({ status: "rejected", rejectionReason: "Too late" })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`/orders/${order1._id}/cancel`)
          .set("Authorization", buyer.authHeader)
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`/delivery/orders/${order1._id}/reassign`)
          .set("Authorization", admin.authHeader)
          .send({ riderId: null })
      ).status,
    ).toBe(409);
    // Reassigning to a DIFFERENT rider after bag pickup is also blocked (H1).
    expect(
      (
        await request(app)
          .patch(`/delivery/orders/${order1._id}/reassign`)
          .set("Authorization", admin.authHeader)
          .send({ riderId: String(otherRider.user._id) })
      ).status,
    ).toBe(409);

    // Check Store A $facet counts (BEFORE delivery).
    const countsRes = await request(app)
      .get(`/store/${storeA._id}/manage/orders/counts`)
      .set("Authorization", ownerA.authHeader);
    expect(countsRes.status).toBe(200);
    const { counts } = countsRes.body.data;
    expect(counts).toEqual({
      all: 3,
      new: 0,
      in_progress: 0,
      ready_for_pickup: 0,
      completed: 1,
      waiting_customer: 1,
      cancelled: 1,
      issues: 2,
    });
    expect(
      counts.new +
        counts.in_progress +
        counts.ready_for_pickup +
        counts.completed +
        counts.waiting_customer +
        counts.cancelled,
    ).toBe(counts.all);

    // Rider starts delivery (Store B auto-marks picked_up) -> delivers with OTP -> both show delivered.
    const startRes = await request(app)
      .patch(`/delivery/orders/${order1._id}/start`)
      .set("Authorization", rider.authHeader);
    expect(startRes.status).toBe(200);

    const bAfterStart = await request(app)
      .get(`/store/${storeB._id}/manage/orders?view=completed`)
      .set("Authorization", ownerB.authHeader);
    expect(bAfterStart.body.data.orders).toHaveLength(1);
    expect(bAfterStart.body.data.orders[0].pickupState).toBe("picked_up");

    const otpNotif: any = await Notification.findOne({
      recipientId: buyer.user._id,
      type: "out_for_delivery",
    } as any)
      .sort({ createdAt: -1 })
      .lean();
    const otpCode = String(otpNotif.message).match(/\b(\d{6})\b/)?.[1];
    expect(otpCode).toBeTruthy();

    const deliverRes = await request(app)
      .patch(`/delivery/orders/${order1._id}/deliver`)
      .set("Authorization", rider.authHeader)
      .send({ confirmationCode: otpCode, codCashReceived: true });
    expect(deliverRes.status).toBe(200);

    const aAfterDeliver = await request(app)
      .get(`/store/${storeA._id}/manage/orders/${order1._id}`)
      .set("Authorization", ownerA.authHeader);
    expect(aAfterDeliver.status).toBe(200);
    expect(aAfterDeliver.body.data.order.pickupState).toBe("delivered");
    expect(aAfterDeliver.body.data.order.stores[0].storeFulfillmentStatus).toBe(
      "delivered",
    );
    expect(aAfterDeliver.body.data.order.stores).toHaveLength(1);
    expect(aAfterDeliver.body.data.order.buyerSnapshot).toBeUndefined();
    expect(aAfterDeliver.body.data.order.payment).toBeUndefined();
    expect(aAfterDeliver.body.data.order.totals).toBeUndefined();
    expect(aAfterDeliver.body.data.order.delivery).toBeUndefined();

    // Ensure M1 regression: a refund statusHistory entry appended after cancel never leaks to store.
    const OrderModel = (await import("../src/apis/order/models/order.model")).default;
    await OrderModel.updateOne(
      { _id: order2._id } as any,
      {
        $push: {
          statusHistory: {
            status: "cancelled",
            changedAt: new Date(),
            note: "Payment refunded (secret_gateway_tx_12345)",
          },
        },
      },
    );
    const aCancelledAfterRefund = await request(app)
      .get(`/store/${storeA._id}/manage/orders/${order2._id}`)
      .set("Authorization", ownerA.authHeader);
    expect(aCancelledAfterRefund.status).toBe(200);
    expect(aCancelledAfterRefund.body.data.order.cancellationReason).toBe(
      "Cancelled by customer",
    );
    expect(
      JSON.stringify(aCancelledAfterRefund.body.data.order),
    ).not.toContain("secret_gateway_tx_12345");
  });
});
