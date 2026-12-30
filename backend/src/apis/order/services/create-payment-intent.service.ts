import crypto from "crypto";
import mongoose, { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { toMinorUnits } from "../../../utils/money.util";
import { mapOrderResponse } from "../../../utils/response-mappers";
import Payment from "../models/payment.model";
import Order from "../models/order.model";
import { getOwnedOrderDocument } from "./order-shared.service";
import { applyDerivedOrderStatus } from "./recompute-order-status.service";
import { createGatewayPaymentSession } from "./payment-gateway.service";

export const createPaymentIntent = async (
  userId: ObjectId | string,
  orderId: ObjectId | string,
) => {
  let savedOrder: InstanceType<typeof Order> | null = null;
  let paymentRecord: any = null;
  let sessionToken = "";

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      savedOrder = null;
      paymentRecord = null;
      sessionToken = "";

      const order = await getOwnedOrderDocument(
        String(userId),
        orderId,
        session,
      );

      if (order.orderStatus === "cancelled") {
        throw new AppError("Cancelled orders cannot be paid", 409);
      }

      if (order.payment.method !== "online") {
        throw new AppError("This order does not use online payment", 400);
      }

      if (order.orderStatus !== "waiting_payment") {
        throw new AppError("Order is not waiting for payment", 409);
      }

      if (order.payment.status === "paid") {
        throw new AppError("Order is already paid", 409);
      }

      const amountMinor = toMinorUnits(order.totals.grandTotal);
      if (amountMinor <= 0) {
        throw new AppError("Order total must be greater than zero", 400);
      }

      const providerOrderId = `ORD-${String(order._id)}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      const gatewaySession = createGatewayPaymentSession({
        orderId: String(order._id),
        providerOrderId,
        amountMinor,
        currency: "EGP",
        customerName: order.buyerSnapshot.name,
        phoneNumber: order.buyerSnapshot.phone,
      });

      const [payment] = await Payment.create(
        [
          {
            orderId: order._id,
            userId: order.userId,
            method: "kashier",
            provider: gatewaySession.provider,
            providerOrderId,
            checkoutUrl: gatewaySession.checkoutUrl,
            phoneNumber: order.buyerSnapshot.phone,
            amountMinor,
            currency: "EGP",
            status: "pending",
            webhookEventIds: [],
            rawResponseMeta: gatewaySession.rawResponseMeta,
          },
        ],
        { session },
      );

      order.payment.status = "pending";
      order.payment.paymentRecordId = payment._id;
      applyDerivedOrderStatus(
        order,
        String(userId),
        `Payment session created (${gatewaySession.provider})`,
      );
      await order.save({ session });

      savedOrder = order;
      paymentRecord = payment;
      sessionToken = gatewaySession.sessionToken;
    });
  } finally {
    await session.endSession();
  }

  if (!savedOrder || !paymentRecord) {
    throw new AppError("Failed to create payment session", 500);
  }

  const finalOrder = savedOrder as InstanceType<typeof Order>;

  return {
    order: mapOrderResponse(finalOrder.toObject()),
    payment: {
      _id: paymentRecord._id,
      provider: paymentRecord.provider,
      providerOrderId: paymentRecord.providerOrderId,
      checkoutUrl: paymentRecord.checkoutUrl,
      amountMinor: paymentRecord.amountMinor,
      amount: finalOrder.totals.grandTotal,
      currency: paymentRecord.currency,
      status: paymentRecord.status,
    },
    paymentIntent: {
      provider: paymentRecord.provider,
      id: paymentRecord.providerOrderId,
      clientSecret: sessionToken,
      checkoutUrl: paymentRecord.checkoutUrl,
      amount: finalOrder.totals.grandTotal,
      currency: paymentRecord.currency,
      status: "requires_confirmation",
    },
  };
};
