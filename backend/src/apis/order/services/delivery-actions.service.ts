import mongoose, { ObjectId } from "mongoose";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import { toMinorUnits } from "../../../utils/money.util";
import { mapOrderResponse } from "../../../utils/response-mappers";
import User, { Role } from "../../auth/models/user.model";
import Wallet from "../../wallet/models/wallet.model";
import { getOrCreateRiderCodWallet } from "../../wallet/services/ledger.service";
import { getOrderDocument, idsEqual, toOrderObjectId } from "./order-shared.service";
import { appendOrderStatusHistory } from "./recompute-order-status.service";
import {
  pickupStoreOrderBag,
  updateOrderDeliveryStatus,
} from "./update-order-delivery-status.service";
import { assertRiderWithinCodCashCap } from "../../wallet/services/cod-settlement.service";

const ensureActiveFulfillmentRider = async (
  riderId: ObjectId | string,
) => {
  const targetRiderId = toOrderObjectId(riderId, "riderId");
  const rider = await User.findOne({
    _id: targetRiderId,
    role: Role.FULFILLMENT,
    isActive: true,
    deletedAt: null,
  } as any)
    .select("_id")
    .lean();

  if (!rider) {
    throw new AppError("Active fulfillment rider not found", 404);
  }

  return targetRiderId;
};

const resolveRiderIdForAssign = async (
  actorId: ObjectId | string,
  actorRole: Role,
  riderId?: ObjectId | string,
) => {
  if (actorRole === Role.ADMIN) {
    if (!riderId) {
      throw new AppError(
        "riderId is required when admin assigns delivery",
        400,
      );
    }
    return ensureActiveFulfillmentRider(riderId);
  }

  if (riderId && !idsEqual(riderId, String(actorId))) {
    throw new AppError("Riders can only assign orders to themselves", 403);
  }

  return toOrderObjectId(String(actorId), "userId");
};

export const assignDeliveryOrder = async (
  orderId: ObjectId | string,
  actorId: ObjectId | string,
  actorRole: Role,
  riderId?: ObjectId | string,
) => {
  const resolvedRiderId = await resolveRiderIdForAssign(
    String(actorId),
    actorRole,
    riderId,
  );
  return updateOrderDeliveryStatus({
    orderId,
    status: "assigned",
    actorId: String(actorId),
    actorRole,
    riderId: resolvedRiderId,
  });
};

export const reassignDeliveryOrder = async (
  orderId: ObjectId | string,
  adminId: ObjectId | string,
  riderId: string | null,
) => {
  const order = await getOrderDocument(orderId);

  if (["cancelled", "delivered"].includes(order.orderStatus)) {
    throw new AppError(
      `Cannot reassign delivery for ${order.orderStatus} order`,
      409,
    );
  }

  if (!["assigned", "collecting"].includes(order.delivery.status)) {
    throw new AppError(
      "Only assigned or collecting orders can be reassigned or unassigned",
      409,
    );
  }

  const now = new Date();
  const hasPickedUpBag = order.stores.some(
    (store) =>
      store.storeFulfillmentStatus === "picked_up" ||
      store.storeFulfillmentStatus === "delivered" ||
      Boolean(store.handedOverAt),
  );
  if (hasPickedUpBag) {
    throw new AppError(
      "Cannot reassign or unassign delivery after store bags have been picked up",
      409,
    );
  }

  if (riderId === null) {
    order.delivery.riderId = undefined;
    order.delivery.status = "none";
    order.delivery.assignedAt = undefined;
    order.delivery.collectedAt = undefined;
    appendOrderStatusHistory(
      order,
      order.orderStatus,
      String(adminId),
      "Delivery unassigned by admin",
    );
    await order.save();
    return mapOrderResponse(order.toObject());
  }

  const targetRiderId = await ensureActiveFulfillmentRider(riderId);
  const isCodWithCap =
    order.payment.method === "cod" &&
    environment.DELIVERY_MAX_COD_CASH_IN_HAND > 0;

  if (isCodWithCap) {
    // Pre-create rider COD wallet OUTSIDE the transaction to avoid concurrent E11000.
    const riderWalletPre = await getOrCreateRiderCodWallet(targetRiderId);
    let savedOrder: any;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const txOrder = await getOrderDocument(orderId, session);
        if (["cancelled", "delivered"].includes(txOrder.orderStatus)) {
          throw new AppError(
            `Cannot reassign delivery for ${txOrder.orderStatus} order`,
            409,
          );
        }
        if (!["assigned", "collecting"].includes(txOrder.delivery.status)) {
          throw new AppError(
            "Only assigned or collecting orders can be reassigned or unassigned",
            409,
          );
        }
        const txHasPickedUp = txOrder.stores.some(
          (store) =>
            store.storeFulfillmentStatus === "picked_up" ||
            store.storeFulfillmentStatus === "delivered" ||
            Boolean(store.handedOverAt),
        );
        if (txHasPickedUp) {
          throw new AppError(
            "Cannot reassign or unassign delivery after store bags have been picked up",
            409,
          );
        }

        await Wallet.findOneAndUpdate(
          { _id: riderWalletPre._id } as any,
          { $inc: { __v: 1 } },
          { session },
        );
        const sameRider =
          txOrder.delivery.riderId &&
          idsEqual(txOrder.delivery.riderId, String(targetRiderId));
        if (!sameRider) {
          await assertRiderWithinCodCashCap(targetRiderId, {
            additionalAmountMinor: toMinorUnits(txOrder.totals.grandTotal),
            session,
          });
        }

        txOrder.delivery.riderId = targetRiderId;
        txOrder.delivery.status = "assigned";
        txOrder.delivery.assignedAt = now;
        txOrder.delivery.collectedAt = undefined;
        appendOrderStatusHistory(
          txOrder,
          txOrder.orderStatus,
          String(adminId),
          "Delivery reassigned by admin",
        );
        await txOrder.save({ session });
        savedOrder = txOrder.toObject();
      });
    } finally {
      await session.endSession();
    }
    return mapOrderResponse(savedOrder);
  }

  order.delivery.riderId = targetRiderId;
  order.delivery.status = "assigned";
  order.delivery.assignedAt = now;
  order.delivery.collectedAt = undefined;
  appendOrderStatusHistory(
    order,
    order.orderStatus,
    String(adminId),
    "Delivery reassigned by admin",
  );

  await order.save();
  return mapOrderResponse(order.toObject());
};

export const collectDeliveryOrder = async (
  orderId: ObjectId | string,
  actorId: ObjectId | string,
  actorRole: Role,
) => {
  return updateOrderDeliveryStatus({
    orderId,
    status: "collecting",
    actorId: String(actorId),
    actorRole,
  });
};

export const startDeliveryOrder = async (
  orderId: ObjectId | string,
  actorId: ObjectId | string,
  actorRole: Role,
) => {
  return updateOrderDeliveryStatus({
    orderId,
    status: "on_the_way",
    actorId: String(actorId),
    actorRole,
  });
};

export const deliverDeliveryOrder = async (
  orderId: ObjectId | string,
  actorId: ObjectId | string,
  actorRole: Role,
  proof?: {
    confirmationCode?: string;
    codCashReceived?: boolean;
    proofPhotoUrl?: string;
    adminOverrideReason?: string;
  },
) => {
  return updateOrderDeliveryStatus({
    orderId,
    status: "delivered",
    actorId: String(actorId),
    actorRole,
    confirmationCode: proof?.confirmationCode,
    codCashReceived: proof?.codCashReceived,
    proofPhotoUrl: proof?.proofPhotoUrl,
    adminOverrideReason: proof?.adminOverrideReason,
  });
};

export const pickupStoreBag = async (
  orderId: ObjectId | string,
  storeId: ObjectId | string,
  actorId: ObjectId | string,
  actorRole: Role,
) => {
  return pickupStoreOrderBag({
    orderId,
    storeId,
    actorId: String(actorId),
    actorRole,
  });
};
