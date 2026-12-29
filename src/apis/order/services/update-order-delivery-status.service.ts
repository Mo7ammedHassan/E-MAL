import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { Role } from "../../auth/models/user.model";
import Order, { DeliveryStatus } from "../models/order.model";
import { incrementOrderProductsSalesCount } from "../../products-and-variants/services/inventory.service";
import { releaseOrderSplitsToAvailable } from "../../wallet/services/order-settlement.service";
import {
  assertRiderWithinCodCashCap,
  recordCodOrderDeliveryLiability,
} from "../../wallet/services/cod-settlement.service";
import {
  getOrderDocument,
  idsEqual,
  toOrderObjectId,
} from "./order-shared.service";
import {
  appendOrderStatusHistory,
  applyDerivedOrderStatus,
  deriveOrderStatus,
} from "./recompute-order-status.service";

interface UpdateOrderDeliveryStatusInput {
  orderId: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  status: DeliveryStatus;
  actorId?: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  actorRole?: Role;
  riderId?: mongoose.ObjectId | mongoose.Types.ObjectId | string;
}

const allowedTransitions: Record<DeliveryStatus, DeliveryStatus[]> = {
  none: ["assigned"],
  assigned: ["collecting"],
  collecting: ["on_the_way"],
  on_the_way: ["delivered"],
  delivered: [],
};

export const updateOrderDeliveryStatus = async (
  input: UpdateOrderDeliveryStatusInput,
) => {
  const oid = toOrderObjectId(input.orderId, "orderId");

  // Atomic conditional assignment prevents concurrent dual-rider assignment races.
  // Increment __v so concurrent optimisticConcurrency saves (e.g. cancelOrder) detect conflict.
  if (input.status === "assigned") {
    if (!input.riderId) {
      throw new AppError("riderId is required when assigning delivery", 400);
    }
    const riderObjId = toOrderObjectId(input.riderId, "riderId");
    const now = new Date();

    const candidateOrder = await Order.findById(oid)
      .select("payment.method")
      .lean();
    if (candidateOrder?.payment?.method === "cod") {
      await assertRiderWithinCodCashCap(riderObjId);
    }

    const assigned = await Order.findOneAndUpdate(
      {
        _id: oid,
        orderStatus: "ready_for_delivery",
        "delivery.status": "none",
      } as any,
      {
        $set: {
          "delivery.status": "assigned",
          "delivery.riderId": riderObjId,
          "delivery.assignedAt": now,
        },
        $inc: { __v: 1 },
        $push: {
          statusHistory: {
            status: "ready_for_delivery",
            changedAt: now,
            actorId: input.actorId
              ? toOrderObjectId(input.actorId, "actorId")
              : riderObjId,
            note: "Delivery rider assigned",
          },
        },
      },
      { returnDocument: "after" },
    ).lean();

    if (!assigned) {
      const existing = await Order.findById(oid)
        .select("orderStatus delivery.status")
        .lean();
      if (!existing) {
        throw new AppError("Order not found", 404);
      }
      if (existing.delivery.status !== "none") {
        throw new AppError("Order is already assigned for delivery", 409);
      }
      throw new AppError("Order is not ready for delivery assignment", 409);
    }

    return mapOrderResponse(assigned);
  }

  if (input.status === "delivered") {
    let deliveredOrder: InstanceType<typeof Order> | null = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        deliveredOrder = null;

        const order = await getOrderDocument(oid, session);

        if (input.actorRole && input.actorRole !== Role.ADMIN) {
          if (
            !input.actorId ||
            !order.delivery.riderId ||
            !idsEqual(order.delivery.riderId, String(input.actorId))
          ) {
            throw new AppError("This delivery order is not assigned to you", 403);
          }
        }

        const currentDerivedStatus = deriveOrderStatus(order);
        if (
          !["ready_for_delivery", "out_for_delivery", "delivered"].includes(
            currentDerivedStatus,
          )
        ) {
          throw new AppError("Order is not in a deliverable state", 409);
        }

        const allowedNext = allowedTransitions[order.delivery.status];
        if (!allowedNext.includes("delivered")) {
          throw new AppError("Invalid delivery status transition", 409);
        }

        if (!order.delivery.riderId) {
          throw new AppError("Delivery rider is not assigned", 409);
        }

        const now = new Date();
        order.delivery.status = "delivered";
        order.delivery.deliveredAt = now;
        if (order.payment.method === "cod") {
          order.payment.status = "paid";
          order.payment.paidAt = now;
          order.payment.codSettlementStatus = "unsettled";
        }

        const historyLenBefore = Array.isArray(order.statusHistory)
          ? order.statusHistory.length
          : 0;
        const nextStatus = applyDerivedOrderStatus(
          order,
          input.actorId,
          "Delivery status updated to delivered",
        );
        const historyLenAfter = Array.isArray(order.statusHistory)
          ? order.statusHistory.length
          : 0;
        if (historyLenAfter === historyLenBefore) {
          appendOrderStatusHistory(
            order,
            nextStatus,
            input.actorId,
            "Delivery status updated to delivered",
          );
        }

        // Save first so optimisticConcurrency prevents duplicate salesCount increments / wallet releases.
        await order.save({ session });
        await incrementOrderProductsSalesCount(order.stores, session);

        if (
          order.payment.method === "online" &&
          order.payment.status === "paid"
        ) {
          await releaseOrderSplitsToAvailable({
            orderId: order._id,
            actorId: input.actorId ? String(input.actorId) : undefined,
            session,
          });
        } else if (order.payment.method === "cod") {
          await recordCodOrderDeliveryLiability({
            order,
            riderId: order.delivery.riderId,
            actorId: input.actorId ? String(input.actorId) : undefined,
            session,
          });
        }

        deliveredOrder = order;
      });
    } finally {
      await session.endSession();
    }

    if (!deliveredOrder) {
      throw new AppError("Order not found", 404);
    }

    return mapOrderResponse(
      (deliveredOrder as InstanceType<typeof Order>).toObject(),
    );
  }

  // Single read + actor ownership check for collect/start.
  const order = await getOrderDocument(oid);

  if (input.actorRole && input.actorRole !== Role.ADMIN) {
    if (
      !input.actorId ||
      !order.delivery.riderId ||
      !idsEqual(order.delivery.riderId, String(input.actorId))
    ) {
      throw new AppError("This delivery order is not assigned to you", 403);
    }
  }

  const currentDerivedStatus = deriveOrderStatus(order);
  if (
    !["ready_for_delivery", "out_for_delivery", "delivered"].includes(
      currentDerivedStatus,
    )
  ) {
    throw new AppError("Order is not in a deliverable state", 409);
  }

  const allowedNext = allowedTransitions[order.delivery.status];
  if (!allowedNext.includes(input.status)) {
    throw new AppError("Invalid delivery status transition", 409);
  }

  if (!order.delivery.riderId) {
    throw new AppError("Delivery rider is not assigned", 409);
  }

  const now = new Date();
  order.delivery.status = input.status;

  if (input.status === "collecting") {
    order.delivery.collectedAt = now;
  } else if (input.status === "on_the_way") {
    order.delivery.startedAt = now;
  }

  const historyLenBefore = Array.isArray(order.statusHistory)
    ? order.statusHistory.length
    : 0;
  const nextStatus = applyDerivedOrderStatus(
    order,
    input.actorId,
    `Delivery status updated to ${input.status}`,
  );
  const historyLenAfter = Array.isArray(order.statusHistory)
    ? order.statusHistory.length
    : 0;
  if (historyLenAfter === historyLenBefore) {
    appendOrderStatusHistory(
      order,
      nextStatus,
      input.actorId,
      `Delivery status updated to ${input.status}`,
    );
  }

  await order.save();
  return mapOrderResponse(order.toObject());
};
