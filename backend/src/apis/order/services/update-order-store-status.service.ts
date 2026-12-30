import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import { Role } from "../../auth/models/user.model";
import { ensureStoreForOwner } from "../../store/products/services/shared/ensure-store-for-owner.util";
import { IMissingOrderItem, StoreOrderStatus } from "../models/order.model";
import {
  getOrderDocument,
  idsEqual,
  toOrderObjectId,
} from "./order-shared.service";
import { applyDerivedOrderStatus } from "./recompute-order-status.service";
import jobQueue from "../../../services/job-queue.service";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";
import { ORDER_NOTIFICATION_EVENTS } from "../../notifications/constants/order-notification.constants";

interface MissingItemInput {
  orderItemId: mongoose.Types.ObjectId | string;
  reason: string;
}

interface UpdateOrderStoreStatusInput {
  orderId: mongoose.Types.ObjectId | string;
  storeId: mongoose.Types.ObjectId | string;
  ownerId: mongoose.Types.ObjectId | string;
  userRole?: Role;
  status?: StoreOrderStatus;
  rejectionReason?: string;
  missingItems?: MissingItemInput[];
}

const ALLOWED_STORE_TRANSITIONS: Record<StoreOrderStatus, StoreOrderStatus[]> = {
  pending: ["preparing", "ready", "rejected"],
  preparing: ["ready", "rejected"],
  ready: [],
  rejected: [],
};

export const updateOrderStoreStatus = async (
  input: UpdateOrderStoreStatusInput,
) => {
  const { sid } = await ensureStoreForOwner(
    String(input.storeId),
    input.ownerId as any,
    input.userRole,
  );
  const order = await getOrderDocument(input.orderId);

  if (
    ["cancelled", "delivered", "out_for_delivery"].includes(order.orderStatus)
  ) {
    throw new AppError(
      `Order cannot be updated by store while status is ${order.orderStatus}`,
      409,
    );
  }

  if (
    ["assigned", "collecting", "on_the_way", "delivered"].includes(
      order.delivery.status,
    )
  ) {
    throw new AppError(
      "Cannot modify store order after delivery assignment",
      409,
    );
  }

  const storeSection = order.stores.find((store) =>
    idsEqual(store.storeId, sid),
  );
  if (!storeSection) {
    throw new AppError("Order does not include this store", 404);
  }

  if (
    storeSection.handedOverAt ||
    storeSection.storeFulfillmentStatus === "picked_up" ||
    storeSection.storeFulfillmentStatus === "delivered"
  ) {
    throw new AppError(
      "Cannot modify store order after handover to rider",
      409,
    );
  }

  const nextMissingItems: IMissingOrderItem[] = [];
  const reasonText = String(input.rejectionReason || "").trim();
  const inferredStatus =
    input.status ||
    (reasonText || (input.missingItems && input.missingItems.length > 0)
      ? "rejected"
      : undefined);

  if (!inferredStatus) {
    throw new AppError("At least one update field is required", 400);
  }

  if (
    storeSection.status === "ready" &&
    order.payment.method === "online" &&
    order.payment.status === "paid"
  ) {
    throw new AppError(
      "Cannot modify a ready store order after online payment is completed",
      409,
    );
  }

  const allowedNext = ALLOWED_STORE_TRANSITIONS[storeSection.status];
  if (!allowedNext.includes(inferredStatus)) {
    throw new AppError(
      `Invalid store order transition from ${storeSection.status} to ${inferredStatus}`,
      409,
    );
  }

  if (inferredStatus === "rejected") {
    if (
      !reasonText &&
      (!input.missingItems || input.missingItems.length === 0)
    ) {
      throw new AppError(
        "rejectionReason or missingItems is required when rejecting a store order",
        400,
      );
    }

    const seenOrderItemIds = new Set<string>();
    for (const missingItem of input.missingItems || []) {
      const orderItemId = toOrderObjectId(
        missingItem.orderItemId,
        "orderItemId",
      );
      const orderItemKey = String(orderItemId);
      if (seenOrderItemIds.has(orderItemKey)) {
        continue;
      }
      seenOrderItemIds.add(orderItemKey);

      const itemExists = storeSection.items.some((item) =>
        idsEqual(item._id, orderItemId),
      );
      const itemReason = String(missingItem.reason || "").trim();

      if (!itemExists) {
        throw new AppError(
          "Missing order item does not belong to this store",
          400,
        );
      }

      if (!itemReason) {
        throw new AppError("Missing item reason is required", 400);
      }

      nextMissingItems.push({
        _id: new mongoose.Types.ObjectId(),
        storeId: sid,
        orderItemId,
        reason: itemReason,
      });
    }
  }

  order.missingItems = order.missingItems.filter(
    (missingItem) => !idsEqual(missingItem.storeId, sid),
  );

  if (nextMissingItems.length > 0) {
    order.missingItems.push(...nextMissingItems);
  }

  storeSection.status = inferredStatus;
  if (inferredStatus === "rejected") {
    storeSection.rejectionReason =
      reasonText ||
      nextMissingItems.map((missingItem) => missingItem.reason).join(", ");
  } else {
    storeSection.rejectionReason = undefined;
  }

  applyDerivedOrderStatus(
    order,
    input.ownerId as any,
    `Store updated section to ${inferredStatus}`,
  );
  await order.save();
  await invalidateStoreDashboardCache(sid);

  if (inferredStatus === "ready") {
    await jobQueue.enqueue("order.notify", {
      orderId: String(order._id),
      eventType: ORDER_NOTIFICATION_EVENTS.ORDER_READY,
    });
  } else if (inferredStatus === "rejected") {
    await jobQueue.enqueue("order.notify", {
      orderId: String(order._id),
      eventType: ORDER_NOTIFICATION_EVENTS.MISSING_ITEMS,
    });
  }
};
