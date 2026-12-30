import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import logger from "../../../utils/logger";
import { toMinorUnits } from "../../../utils/money.util";
import { mapOrderResponse } from "../../../utils/response-mappers";
import Payment from "../models/payment.model";
import { getOrderDocument, toOrderObjectId } from "./order-shared.service";
import { appendOrderStatusHistory } from "./recompute-order-status.service";
import { executeGatewayRefund } from "./payment-gateway.service";
import { reverseOnlineOrderPayment } from "../../wallet/services/order-settlement.service";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";

export interface RefundOrderPaymentInput {
  orderId: string;
  actorId: string;
  reason?: string;
  paymentId?: string;
}

const REFUND_LEASE_MS = 2 * 60 * 1000;

/**
 * Executes a gateway refund for a cancelled online order and atomically
 * reverses Order, Payment, PaymentSplits, and double-entry wallet ledger.
 * Uses an atomic refund lease on `Payment` so concurrent callers can never
 * double-refund at the gateway, while keeping gateway HTTP OUTSIDE DB transactions.
 */
export const refundOrderPayment = async (input: RefundOrderPaymentInput) => {
  const oid = toOrderObjectId(input.orderId, "orderId");
  const aid = toOrderObjectId(input.actorId, "actorId");

  // Phase 1: Validate eligibility and atomically acquire refund lease on Payment.
  const preOrder = await getOrderDocument(oid);
  if (preOrder.payment.method !== "online") {
    throw new AppError("Only online payment orders can be refunded", 400);
  }
  if (preOrder.orderStatus !== "cancelled") {
    throw new AppError("Only cancelled orders can be refunded", 409);
  }
  if (preOrder.payment.status === "refunded") {
    const existingPayment = preOrder.payment.paymentRecordId
      ? await Payment.findById(preOrder.payment.paymentRecordId).lean()
      : null;
    return {
      order: mapOrderResponse(preOrder.toObject()),
      payment: existingPayment,
      alreadyRefunded: true,
    };
  }
  if (!["paid", "refund_pending"].includes(preOrder.payment.status)) {
    throw new AppError(
      `Order payment cannot be refunded from status ${preOrder.payment.status}`,
      409,
    );
  }

  const candidatePayment = input.paymentId
    ? await Payment.findOne({
        _id: toOrderObjectId(input.paymentId, "paymentId"),
        orderId: oid,
      } as any)
        .select("_id")
        .lean()
    : preOrder.payment.paymentRecordId
      ? await Payment.findById(preOrder.payment.paymentRecordId)
          .select("_id")
          .lean()
      : await Payment.findOne({
          orderId: oid,
          status: { $in: ["paid", "refund_pending"] },
        } as any)
          .select("_id")
          .lean();

  if (!candidatePayment) {
    throw new AppError("Payment record not found for this order", 404);
  }

  const leaseNow = new Date();
  const leaseCutoff = new Date(leaseNow.getTime() - REFUND_LEASE_MS);
  const idempotencyKey = `refund:${String(candidatePayment._id)}`;
  const claimedPayment = await Payment.findOneAndUpdate(
    {
      _id: candidatePayment._id,
      status: { $in: ["paid", "refund_pending"] },
      $or: [
        { refundInProgress: { $ne: true } },
        { refundAttemptedAt: { $lt: leaseCutoff } },
      ],
    } as any,
    {
      $set: {
        status: "refund_pending",
        refundInProgress: true,
        refundAttemptedAt: leaseNow,
        refundIdempotencyKey: idempotencyKey,
      },
      $inc: { __v: 1 },
    },
    { returnDocument: "after" },
  );

  if (!claimedPayment) {
    throw new AppError("Refund is already in progress or completed", 409);
  }

  if (preOrder.payment.status === "paid") {
    preOrder.payment.status = "refund_pending";
    await preOrder.save().catch(() => {});
  }

  // Phase 2: Call external payment gateway OUTSIDE any DB transaction.
  // If a prior attempt already persisted `refundTransactionId`, skip the gateway call
  // and resume directly at Phase 3 so retries are strictly idempotent.
  const amountMinor = toMinorUnits(preOrder.totals.grandTotal);
  let refundResult: {
    refundTransactionId: string;
    rawResponseMeta?: Record<string, unknown>;
  };
  if (claimedPayment.refundTransactionId) {
    refundResult = {
      refundTransactionId: claimedPayment.refundTransactionId,
      rawResponseMeta:
        (claimedPayment.rawResponseMeta as any)?.refund || undefined,
    };
  } else {
    try {
      refundResult = await executeGatewayRefund({
        provider: claimedPayment.provider,
        providerOrderId: claimedPayment.providerOrderId,
        transactionId: claimedPayment.transactionId,
        amountMinor,
        currency: claimedPayment.currency,
        reason: input.reason,
        idempotencyKey: claimedPayment.refundIdempotencyKey || idempotencyKey,
      });
    } catch (err: any) {
      // Only release the refund lease on definitive gateway/config failures (not timeouts),
      // fenced by `refundAttemptedAt: leaseNow` so a stale attempt never clears a newer lease.
      const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
      if (!isTimeout) {
        await Payment.updateOne(
          { _id: claimedPayment._id, refundAttemptedAt: leaseNow } as any,
          { $set: { refundInProgress: false }, $inc: { __v: 1 } },
        ).catch((releaseErr) => {
          logger.error(
            { err: releaseErr, paymentId: String(claimedPayment._id) },
            "[Refund] Failed to release refund lease",
          );
        });
      }
      throw err;
    }

    // Durably persist gateway refundTransactionId BEFORE Phase 3 so any DB retry skips Phase 2.
    const existingMeta =
      claimedPayment.rawResponseMeta &&
      typeof claimedPayment.rawResponseMeta === "object" &&
      !Array.isArray(claimedPayment.rawResponseMeta)
        ? claimedPayment.rawResponseMeta
        : {};
    try {
      await Payment.updateOne(
        { _id: claimedPayment._id, refundAttemptedAt: leaseNow } as any,
        {
          $set: {
            refundTransactionId: refundResult.refundTransactionId,
            rawResponseMeta: {
              ...existingMeta,
              refund: refundResult.rawResponseMeta,
            },
          },
          $inc: { __v: 1 },
        },
      );
    } catch (persistErr) {
      logger.error(
        {
          err: persistErr,
          paymentId: String(claimedPayment._id),
          refundTransactionId: refundResult.refundTransactionId,
        },
        "[Refund] CRITICAL: failed to persist gateway refundTransactionId",
      );
      throw persistErr;
    }
  }

  // Phase 3: Commit refunded status + reversing ledger entries atomically.
  let finalOrder: any = null;
  let finalPayment: any = null;
  let alreadyRefunded = false;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      finalOrder = null;
      finalPayment = null;
      alreadyRefunded = false;

      const order = await getOrderDocument(oid, session);
      const payment = await Payment.findById(claimedPayment._id).session(
        session,
      );
      if (!payment) {
        throw new AppError("Payment record not found", 404);
      }

      if (order.payment.status === "refunded") {
        payment.refundInProgress = false;
        await payment.save({ session });
        finalOrder = order;
        finalPayment = payment;
        alreadyRefunded = true;
        return;
      }

      if (
        order.orderStatus !== "cancelled" ||
        !["paid", "refund_pending"].includes(order.payment.status)
      ) {
        throw new AppError(
          "Order is no longer eligible for refund completion",
          409,
        );
      }

      const now = new Date();
      order.payment.status = "refunded";
      if (!order.payment.paymentRecordId) {
        order.payment.paymentRecordId = payment._id;
      }
      appendOrderStatusHistory(
        order,
        order.orderStatus,
        aid,
        input.reason
          ? `Payment refunded (${input.reason})`
          : `Payment refunded (${refundResult.refundTransactionId})`,
      );
      await order.save({ session });

      payment.status = "refunded";
      payment.refundInProgress = false;
      payment.refundTransactionId = refundResult.refundTransactionId;
      payment.refundedAt = now;
      payment.rawResponseMeta = {
        ...(payment.rawResponseMeta || {}),
        refund: refundResult.rawResponseMeta,
      };
      await payment.save({ session });

      await reverseOnlineOrderPayment({
        order,
        paymentId: String(payment._id),
        actorId: aid,
        session,
      });

      finalOrder = order;
      finalPayment = payment;
    });
  } finally {
    await session.endSession();
  }

  if (!alreadyRefunded && Array.isArray(finalOrder?.stores)) {
    await Promise.all(
      finalOrder.stores.map((s: any) => invalidateStoreDashboardCache(s.storeId)),
    );
  }

  return {
    order: mapOrderResponse(finalOrder.toObject()),
    payment: {
      _id: finalPayment._id,
      provider: finalPayment.provider,
      providerOrderId: finalPayment.providerOrderId,
      transactionId: finalPayment.transactionId ?? null,
      refundTransactionId: finalPayment.refundTransactionId ?? null,
      amountMinor: finalPayment.amountMinor,
      currency: finalPayment.currency,
      status: finalPayment.status,
      refundedAt: finalPayment.refundedAt ?? null,
    },
    alreadyRefunded,
  };
};
