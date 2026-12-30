import crypto from "crypto";
import mongoose from "mongoose";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import hashWithCrypto from "../../../utils/hash-with-crypto";
import { toMinorUnits } from "../../../utils/money.util";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { Role } from "../../auth/models/user.model";
import { createNotification } from "../../notifications/services";
import {
  NotificationEntityType,
  NotificationEvent,
} from "../../notifications/constants/notification.constants";
import jobQueue from "../../../services/job-queue.service";
import logger from "../../../utils/logger";
import Order, { DeliveryStatus } from "../models/order.model";
import Payment from "../models/payment.model";
import { incrementOrderProductsSalesCount } from "../../products-and-variants/services/inventory.service";
import {
  invalidateProductCache,
  invalidateStoreDashboardCache,
} from "../../../services/cache-invalidation.util";
import { releaseOrderSplitsToAvailable } from "../../wallet/services/order-settlement.service";
import {
  assertRiderWithinCodCashCap,
  recordCodOrderDeliveryLiability,
} from "../../wallet/services/cod-settlement.service";
import { getOrCreateRiderCodWallet } from "../../wallet/services/ledger.service";
import Wallet from "../../wallet/models/wallet.model";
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

export const MAX_DELIVERY_OTP_ATTEMPTS = 5;
export const DELIVERY_OTP_TTL_MS = 24 * 60 * 60 * 1000;

interface UpdateOrderDeliveryStatusInput {
  orderId: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  status: DeliveryStatus;
  actorId?: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  actorRole?: Role;
  riderId?: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  confirmationCode?: string;
  codCashReceived?: boolean;
  proofPhotoUrl?: string;
  adminOverrideReason?: string;
}

const allowedTransitions: Record<DeliveryStatus, DeliveryStatus[]> = {
  none: ["assigned"],
  assigned: ["collecting"],
  collecting: ["on_the_way"],
  on_the_way: ["delivered"],
  delivered: [],
};

const verifyDeliveryOtpTimingSafe = (
  plainCode: string,
  expectedHashHex: string,
): boolean => {
  const candidateBuf = Buffer.from(hashWithCrypto(plainCode), "hex");
  const expectedBuf = Buffer.from(expectedHashHex, "hex");
  return (
    candidateBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(candidateBuf, expectedBuf)
  );
};

export const generateDeliveryOtp = () => {
  const code = String(crypto.randomInt(100000, 1000000));
  const hash = hashWithCrypto(code);
  const expiresAt = new Date(Date.now() + DELIVERY_OTP_TTL_MS);
  return { code, hash, expiresAt };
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
      .select("payment.method totals.grandTotal")
      .lean();
    const isCodWithCap =
      candidateOrder?.payment?.method === "cod" &&
      environment.DELIVERY_MAX_COD_CASH_IN_HAND > 0;

    // Pre-create rider COD wallet OUTSIDE the transaction so concurrent first-time
    // assignments never hit a non-retryable E11000 inside withTransaction().
    const riderWalletPre = isCodWithCap
      ? await getOrCreateRiderCodWallet(riderObjId)
      : null;

    const performAssign = async (session?: mongoose.ClientSession) => {
      if (isCodWithCap && session && riderWalletPre) {
        // Acquire a per-rider write lock on the rider's COD wallet so concurrent
        // COD assignments across distinct orders serialize and cannot bypass the cap.
        await Wallet.findOneAndUpdate(
          { _id: riderWalletPre._id } as any,
          { $inc: { __v: 1 } },
          { session },
        );
        // Re-read payment method & grandTotal inside the transaction to prevent TOCTOU.
        const txCandidate = await Order.findById(oid)
          .select("payment.method totals.grandTotal")
          .session(session)
          .lean();
        if (txCandidate?.payment?.method === "cod") {
          await assertRiderWithinCodCashCap(riderObjId, {
            additionalAmountMinor: toMinorUnits(
              txCandidate.totals?.grandTotal ?? 0,
            ),
            session,
          });
        }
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
        { returnDocument: "after", ...(session ? { session } : {}) },
      ).lean();

      if (!assigned) {
        const existingQuery = Order.findById(oid).select(
          "orderStatus delivery.status",
        );
        if (session) existingQuery.session(session);
        const existing = await existingQuery.lean();
        if (!existing) {
          throw new AppError("Order not found", 404);
        }
        if (existing.delivery.status !== "none") {
          throw new AppError("Order is already assigned for delivery", 409);
        }
        throw new AppError("Order is not ready for delivery assignment", 409);
      }

      return assigned;
    };

    let assigned: any;
    if (isCodWithCap) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          assigned = await performAssign(session);
        });
      } finally {
        await session.endSession();
      }
    } else {
      assigned = await performAssign();
    }

    return mapOrderResponse(assigned);
  }

  if (input.status === "delivered") {
    const hasOverrideInput = Boolean(input.adminOverrideReason?.trim());
    if (hasOverrideInput && input.actorRole !== Role.ADMIN) {
      throw new AppError("Only admin can use delivery override", 403);
    }
    const isAdminOverride =
      input.actorRole === Role.ADMIN && hasOverrideInput;

    // Atomically reserve an OTP attempt BEFORE verifying the hash so concurrent
    // guesses cannot bypass MAX_DELIVERY_OTP_ATTEMPTS (5).
    if (!isAdminOverride) {
      if (!input.confirmationCode) {
        throw new AppError("Delivery confirmation code is required", 400);
      }

      const preCheck = await Order.findById(oid)
        .select("orderStatus delivery userId payment.method")
        .lean();
      if (!preCheck) {
        throw new AppError("Order not found", 404);
      }
      if (input.actorRole && input.actorRole !== Role.ADMIN) {
        if (
          !input.actorId ||
          !preCheck.delivery.riderId ||
          !idsEqual(preCheck.delivery.riderId, String(input.actorId))
        ) {
          throw new AppError("This delivery order is not assigned to you", 403);
        }
      }
      if (preCheck.orderStatus === "cancelled") {
        throw new AppError("Order has been cancelled", 409);
      }
      if (preCheck.delivery.status !== "on_the_way") {
        throw new AppError("Invalid delivery status transition", 409);
      }
      if (
        preCheck.payment?.method === "cod" &&
        input.codCashReceived !== true
      ) {
        throw new AppError(
          "COD cash receipt confirmation (codCashReceived: true) is required to complete COD delivery",
          400,
        );
      }
      const nowPre = new Date();
      if (
        !preCheck.delivery.confirmationOtpHash ||
        !preCheck.delivery.confirmationOtpExpiresAt ||
        preCheck.delivery.confirmationOtpExpiresAt.getTime() <= nowPre.getTime()
      ) {
        throw new AppError(
          "Delivery confirmation code has expired. Ask customer to regenerate.",
          409,
        );
      }

      const reserved = await Order.findOneAndUpdate(
        {
          _id: oid,
          orderStatus: { $ne: "cancelled" },
          "delivery.status": "on_the_way",
          "delivery.confirmationOtpExpiresAt": { $gt: nowPre },
          "delivery.confirmationOtpAttempts": {
            $lt: MAX_DELIVERY_OTP_ATTEMPTS,
          },
        } as any,
        { $inc: { "delivery.confirmationOtpAttempts": 1, __v: 1 } },
        { returnDocument: "after" },
      )
        .select("delivery.confirmationOtpHash")
        .lean();

      if (!reserved) {
        throw new AppError(
          "Maximum confirmation attempts exceeded. Ask customer to regenerate the code.",
          429,
        );
      }

      const codeMatches =
        Boolean(reserved.delivery.confirmationOtpHash) &&
        verifyDeliveryOtpTimingSafe(
          input.confirmationCode,
          reserved.delivery.confirmationOtpHash!,
        );
      if (!codeMatches) {
        throw new AppError("Invalid delivery confirmation code", 400);
      }
    }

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
        if (
          order.payment.method === "cod" &&
          input.codCashReceived !== true
        ) {
          throw new AppError(
            "COD cash receipt confirmation (codCashReceived: true) is required to complete COD delivery",
            400,
          );
        }

        order.delivery.status = "delivered";
        order.delivery.deliveredAt = now;
        if (!isAdminOverride) {
          order.delivery.confirmationVerifiedAt = now;
        }
        order.delivery.confirmationOtpHash = undefined;
        order.delivery.confirmationOtpExpiresAt = undefined;
        if (Array.isArray(order.stores)) {
          for (const storeSection of order.stores) {
            if (storeSection.status === "rejected") continue;
            storeSection.storeFulfillmentStatus = "delivered";
            storeSection.handedOverAt = storeSection.handedOverAt ?? now;
            storeSection.handedOverByRiderId =
              storeSection.handedOverByRiderId ?? order.delivery.riderId;
          }
        }
        if (input.proofPhotoUrl) {
          order.delivery.proofPhotoUrl = input.proofPhotoUrl.trim();
        }
        if (order.payment.method === "cod") {
          const codAmountMinor = toMinorUnits(order.totals.grandTotal);
          order.delivery.codCashConfirmed = true;
          order.payment.status = "paid";
          order.payment.paidAt = now;
          order.payment.codSettlementStatus =
            codAmountMinor > 0 ? "unsettled" : "settled";

          if (codAmountMinor > 0) {
            const existingCodPayment = await Payment.findOne({
              providerOrderId: `COD-${String(order._id)}`,
            } as any)
              .session(session)
              .lean();
            if (!existingCodPayment) {
              const [codPayment] = await Payment.create(
                [
                  {
                    orderId: order._id,
                    userId: order.userId,
                    method: "cod",
                    provider: "cod",
                    providerOrderId: `COD-${String(order._id)}`,
                    amountMinor: codAmountMinor,
                    currency: "EGP",
                    status: "paid",
                    paidAt: now,
                    phoneNumber: order.buyerSnapshot.phone,
                    webhookEventIds: [],
                    rawResponseMeta: { codCashConfirmed: true },
                  },
                ],
                { session },
              );
              order.payment.paymentRecordId = codPayment._id;
            }
          }
        }

        const note = isAdminOverride
          ? `Delivered with admin override (${input.adminOverrideReason!.trim()})`
          : "Delivery status updated to delivered (proof verified)";

        const historyLenBefore = Array.isArray(order.statusHistory)
          ? order.statusHistory.length
          : 0;
        const nextStatus = applyDerivedOrderStatus(order, input.actorId, note);
        const historyLenAfter = Array.isArray(order.statusHistory)
          ? order.statusHistory.length
          : 0;
        if (historyLenAfter === historyLenBefore) {
          appendOrderStatusHistory(order, nextStatus, input.actorId, note);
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

    const finalDelivered = deliveredOrder as InstanceType<typeof Order>;
    await invalidateProductCache();
    await Promise.all(
      finalDelivered.stores.map((s) => invalidateStoreDashboardCache(s.storeId)),
    );

    await jobQueue
      .enqueue("notification.create", {
        recipientId: String(finalDelivered.userId),
        title: "Order Delivered",
        message: `Your order ${String(finalDelivered._id)} has been delivered successfully.`,
        type: NotificationEvent.order_delivered,
        entityType: NotificationEntityType.order,
        entityId: finalDelivered._id as any,
      })
      .catch((err: any) => {
        logger.error(
          { err: err?.message || String(err), orderId: String(finalDelivered._id) },
          "[Delivery] Failed enqueueing order_delivered notification",
        );
      });

    return mapOrderResponse(finalDelivered.toObject());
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

  let generatedCustomerOtp: string | null = null;
  if (input.status === "collecting") {
    order.delivery.collectedAt = now;
  } else if (input.status === "on_the_way") {
    order.delivery.startedAt = now;
    if (Array.isArray(order.stores)) {
      for (const storeSection of order.stores) {
        if (storeSection.status === "rejected") continue;
        if (
          storeSection.storeFulfillmentStatus !== "picked_up" &&
          storeSection.storeFulfillmentStatus !== "delivered"
        ) {
          storeSection.storeFulfillmentStatus = "picked_up";
          storeSection.handedOverAt = storeSection.handedOverAt ?? now;
          storeSection.handedOverByRiderId =
            storeSection.handedOverByRiderId ?? order.delivery.riderId;
        }
      }
    }
    const otp = generateDeliveryOtp();
    order.delivery.confirmationOtpHash = otp.hash;
    order.delivery.confirmationOtpExpiresAt = otp.expiresAt;
    order.delivery.confirmationOtpAttempts = 0;
    generatedCustomerOtp = otp.code;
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

  // Send OTP ONLY to the customer notification feed — never return it in rider HTTP response.
  if (generatedCustomerOtp) {
    await createNotification({
      recipientId: String(order.userId),
      title: "Delivery Confirmation Code",
      message: `Your order ${String(order._id)} is on the way. Share code ${generatedCustomerOtp} with the rider upon receipt.`,
      externalMessage: `Your order ${String(order._id)} is on the way. Open the E-Mall app to view your delivery confirmation code.`,
      type: NotificationEvent.out_for_delivery,
      entityType: NotificationEntityType.order,
      entityId: order._id as any,
    }).catch((err: any) => {
      logger.error(
        { err: err?.message || String(err), orderId: String(order._id) },
        "[DeliveryOTP] Failed notifying customer with confirmation code",
      );
    });
  }

  return mapOrderResponse(order.toObject());
};

interface PickupStoreOrderBagInput {
  orderId: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  storeId: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  actorId?: mongoose.ObjectId | mongoose.Types.ObjectId | string;
  actorRole?: Role;
}

export const pickupStoreOrderBag = async (input: PickupStoreOrderBagInput) => {
  const oid = toOrderObjectId(input.orderId, "orderId");
  const sid = toOrderObjectId(input.storeId, "storeId");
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

  if (order.orderStatus === "cancelled") {
    throw new AppError("Cannot pick up bags from a cancelled order", 409);
  }

  if (order.delivery.status !== "collecting") {
    throw new AppError(
      "Store bags can only be picked up while delivery status is collecting",
      409,
    );
  }

  const storeSection = order.stores.find((store) =>
    idsEqual(store.storeId, sid),
  );
  if (!storeSection) {
    throw new AppError("Order does not include this store", 404);
  }

  if (!order.delivery.riderId) {
    throw new AppError("Delivery rider is not assigned", 409);
  }

  if (storeSection.status !== "ready") {
    throw new AppError(
      "Store order must be ready before rider pickup",
      409,
    );
  }

  if (
    storeSection.storeFulfillmentStatus === "picked_up" ||
    storeSection.storeFulfillmentStatus === "delivered"
  ) {
    return mapOrderResponse(order.toObject());
  }

  const now = new Date();
  storeSection.storeFulfillmentStatus = "picked_up";
  storeSection.handedOverAt = now;
  storeSection.handedOverByRiderId = order.delivery.riderId;
  appendOrderStatusHistory(
    order,
    order.orderStatus,
    input.actorId ? String(input.actorId) : undefined,
    `Store bag picked up by rider (${storeSection.storeNameSnapshot})`,
  );

  await order.save();
  return mapOrderResponse(order.toObject());
};
