import Order from "../../order/models/order.model";
import Store from "../../store/models/store.model";
import logger from "../../../utils/logger";
import { createNotification } from "./index";
import {
  ORDER_NOTIFICATION_EVENTS,
  ORDER_NOTIFICATION_ENTITY_TYPES,
  OrderNotificationEventType,
} from "../constants/order-notification.constants";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

const extractStoreIdString = (rawStoreId: any): string | null => {
  if (!rawStoreId) return null;
  if (typeof rawStoreId === "object" && rawStoreId._id) {
    return String(rawStoreId._id);
  }
  return String(rawStoreId);
};

async function resolveStoreOwnerIds(storeIds: unknown[]): Promise<string[]> {
  const uniqueStoreIds = Array.from(
    new Set(
      storeIds
        .map(extractStoreIdString)
        .filter((id): id is string => Boolean(id && OBJECT_ID_HEX_REGEX.test(id))),
    ),
  );

  if (uniqueStoreIds.length === 0) {
    return [];
  }

  const stores = await Store.find({ _id: { $in: uniqueStoreIds } } as any)
    .select("ownerId")
    .lean();

  return Array.from(
    new Set(
      stores
        .map((store: any) => (store?.ownerId ? String(store.ownerId) : null))
        .filter((id): id is string => Boolean(id && OBJECT_ID_HEX_REGEX.test(id))),
    ),
  );
}

async function dispatchNotifications(
  eventType: OrderNotificationEventType,
  tasks: Promise<unknown>[],
): Promise<void> {
  const results = await Promise.allSettled(tasks);
  for (const result of results) {
    if (result.status === "rejected") {
      logger.error(
        { eventType, err: result.reason?.message || String(result.reason) },
        "[NotifyOrderEvent] Failed dispatching notification",
      );
    }
  }
}

/**
 * Centralized handler for all order-related notifications.
 */
export async function notifyOrderEvent(
  order: InstanceType<typeof Order>,
  eventType: OrderNotificationEventType,
): Promise<void> {
  try {
    switch (eventType) {
      case ORDER_NOTIFICATION_EVENTS.ORDER_CREATED:
        await notifyOrderCreated(order);
        break;

      case ORDER_NOTIFICATION_EVENTS.ORDER_READY:
        await notifyOrderReady(order);
        break;

      case ORDER_NOTIFICATION_EVENTS.MISSING_ITEMS:
        await notifyMissingItems(order);
        break;

      case ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED:
        await notifyOrderCancelled(order);
        break;

      default:
        break;
    }
  } catch (error: any) {
    // Log but don't throw - notification failure shouldn't break order flow.
    logger.error(
      { eventType, err: error?.message || String(error) },
      "[NotifyOrderEvent] Failed to notify",
    );
  }
}

/**
 * Notify when an order is created.
 * Recipients: customer + all involved store owners.
 */
async function notifyOrderCreated(
  order: InstanceType<typeof Order>,
): Promise<void> {
  const orderId = String(order._id);
  const customerId = String(order.userId);
  const storeIds = (order.stores || []).map((store: any) => store.storeId);
  const ownerIds = await resolveStoreOwnerIds(storeIds);

  const tasks: Promise<unknown>[] = [
    createNotification({
      recipientId: customerId,
      title: "Order Confirmed",
      message: `Your order has been created successfully. Order ID: ${orderId}`,
      type: ORDER_NOTIFICATION_EVENTS.ORDER_CREATED,
      entityType: ORDER_NOTIFICATION_ENTITY_TYPES.ORDER,
      entityId: order._id as any,
    }),
    ...ownerIds.map((ownerId) =>
      createNotification({
        recipientId: ownerId,
        title: "New Order Received",
        message: `You received a new order. Order ID: ${orderId}`,
        type: ORDER_NOTIFICATION_EVENTS.ORDER_CREATED,
        entityType: ORDER_NOTIFICATION_ENTITY_TYPES.ORDER,
        entityId: order._id as any,
      }),
    ),
  ];

  await dispatchNotifications(ORDER_NOTIFICATION_EVENTS.ORDER_CREATED, tasks);
}

/**
 * Notify when an order is ready.
 * Recipient: customer only (if all stores are ready).
 */
async function notifyOrderReady(
  order: InstanceType<typeof Order>,
): Promise<void> {
  const stores = Array.isArray(order.stores) ? order.stores : [];
  const allStoresReady =
    stores.length > 0 && stores.every((store: any) => store.status === "ready");

  if (!allStoresReady) {
    return;
  }

  const orderId = String(order._id);

  await createNotification({
    recipientId: String(order.userId),
    title: "Order Ready",
    message: `Your order is ready for pickup/delivery. Order ID: ${orderId}`,
    type: ORDER_NOTIFICATION_EVENTS.ORDER_READY,
    entityType: ORDER_NOTIFICATION_ENTITY_TYPES.ORDER,
    entityId: order._id as any,
  });
}

/**
 * Notify when an order has missing items or a full store rejection.
 * Recipient: customer only.
 */
async function notifyMissingItems(
  order: InstanceType<typeof Order>,
): Promise<void> {
  const missingItemsCount = Array.isArray(order.missingItems)
    ? order.missingItems.length
    : 0;
  const rejectedStores = (order.stores || []).filter(
    (store: any) => store.status === "rejected",
  );

  if (missingItemsCount === 0 && rejectedStores.length === 0) {
    return;
  }

  const orderId = String(order._id);
  const parts: string[] = [];
  let title = "Items Unavailable";

  if (missingItemsCount > 0) {
    parts.push(
      missingItemsCount === 1
        ? "1 item in your order is unavailable."
        : `${missingItemsCount} items in your order are unavailable.`,
    );
  }

  if (rejectedStores.length === 1) {
    if (missingItemsCount === 0) {
      title = "Store Rejected Order Items";
    }
    const rejectedStore: any = rejectedStores[0];
    const storeName = rejectedStore.storeNameSnapshot || "A store";
    const reason = rejectedStore.rejectionReason
      ? ` (${rejectedStore.rejectionReason})`
      : "";
    parts.push(`${storeName} rejected your order${reason}.`);
  } else if (rejectedStores.length > 1) {
    if (missingItemsCount === 0) {
      title = "Store Rejected Order Items";
    }
    parts.push(`${rejectedStores.length} stores could not fulfill your order.`);
  }

  await createNotification({
    recipientId: String(order.userId),
    title,
    message: `${parts.join(" ")} Order ID: ${orderId}`,
    type: ORDER_NOTIFICATION_EVENTS.MISSING_ITEMS,
    entityType: ORDER_NOTIFICATION_ENTITY_TYPES.ORDER,
    entityId: order._id as any,
  });
}

/**
 * Notify when an order is cancelled.
 * Recipients: customer + all involved store owners.
 */
async function notifyOrderCancelled(
  order: InstanceType<typeof Order>,
): Promise<void> {
  const orderId = String(order._id);
  const storeIds = (order.stores || []).map((store: any) => store.storeId);
  const ownerIds = await resolveStoreOwnerIds(storeIds);

  const tasks: Promise<unknown>[] = [
    createNotification({
      recipientId: String(order.userId),
      title: "Order Cancelled",
      message: `Your order has been cancelled. Order ID: ${orderId}`,
      type: ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED,
      entityType: ORDER_NOTIFICATION_ENTITY_TYPES.ORDER,
      entityId: order._id as any,
    }),
    ...ownerIds.map((ownerId) =>
      createNotification({
        recipientId: ownerId,
        title: "Order Cancelled",
        message: `An order has been cancelled. Order ID: ${orderId}`,
        type: ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED,
        entityType: ORDER_NOTIFICATION_ENTITY_TYPES.ORDER,
        entityId: order._id as any,
      }),
    ),
  ];

  await dispatchNotifications(ORDER_NOTIFICATION_EVENTS.ORDER_CANCELLED, tasks);
}
