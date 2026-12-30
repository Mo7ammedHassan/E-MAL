import mongoose from "mongoose";
import { IOrder, IOrderStatusHistoryEntry, OrderStatus } from "../models/order.model";

type OrderStatusSource = Pick<
  IOrder,
  "stores" | "payment" | "delivery" | "orderStatus"
>;

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const deriveOrderStatus = (order: OrderStatusSource): OrderStatus => {
  if (order.orderStatus === "cancelled") {
    return "cancelled";
  }

  if (order.delivery.status === "delivered") {
    return "delivered";
  }

  if (order.delivery.status === "on_the_way") {
    return "out_for_delivery";
  }

  // Prevent backward regression once a rider has been assigned or is collecting.
  if (
    order.delivery.status === "assigned" ||
    order.delivery.status === "collecting"
  ) {
    return "ready_for_delivery";
  }

  if (order.stores.some((store) => store.status === "rejected")) {
    return "waiting_customer_decision";
  }

  const allStoresReady =
    order.stores.length > 0 &&
    order.stores.every((store) => store.status === "ready");

  if (allStoresReady) {
    if (order.payment.method === "online" && order.payment.status !== "paid") {
      return "waiting_payment";
    }

    return "ready_for_delivery";
  }

  if (order.stores.some((store) => store.status === "pending")) {
    return "waiting_store_acceptance";
  }

  return "preparing";
};

export const appendOrderStatusHistory = (
  order: { statusHistory?: IOrderStatusHistoryEntry[] },
  status: OrderStatus,
  actorId?: mongoose.Types.ObjectId | mongoose.ObjectId | string,
  note?: string,
) => {
  if (!Array.isArray(order.statusHistory)) {
    order.statusHistory = [];
  }

  const entry: IOrderStatusHistoryEntry = {
    status,
    changedAt: new Date(),
  };

  if (actorId) {
    const actorStr = String(actorId);
    if (OBJECT_ID_HEX_REGEX.test(actorStr)) {
      entry.actorId = new mongoose.Types.ObjectId(actorStr);
    }
  }

  if (note) {
    entry.note = note;
  }

  order.statusHistory.push(entry);
};

export const applyDerivedOrderStatus = (
  order: {
    stores: IOrder["stores"];
    payment: IOrder["payment"];
    delivery: IOrder["delivery"];
    orderStatus: OrderStatus;
    waitingPaymentAt?: Date;
    statusHistory?: IOrderStatusHistoryEntry[];
  },
  actorId?: mongoose.Types.ObjectId | mongoose.ObjectId | string,
  note?: string,
) => {
  const previousStatus = order.orderStatus;
  const nextStatus = deriveOrderStatus(order);
  order.orderStatus = nextStatus;

  if (nextStatus === "waiting_payment") {
    if (previousStatus !== "waiting_payment" || !order.waitingPaymentAt) {
      order.waitingPaymentAt = new Date();
    }
  } else if (order.waitingPaymentAt !== undefined) {
    order.waitingPaymentAt = undefined;
  }

  const isEmptyHistory =
    !Array.isArray(order.statusHistory) || order.statusHistory.length === 0;
  if (isEmptyHistory || nextStatus !== previousStatus) {
    appendOrderStatusHistory(order, nextStatus, actorId, note);
  }

  return nextStatus;
};
