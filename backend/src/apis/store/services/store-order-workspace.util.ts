import mongoose from "mongoose";

export const STORE_ORDER_VIEWS = [
  "new",
  "in_progress",
  "ready_for_pickup",
  "completed",
  "waiting_customer",
  "cancelled",
] as const;

export const STORE_ORDER_FILTER_VIEWS = [
  "all",
  ...STORE_ORDER_VIEWS,
  "issues",
] as const;

export const STORE_PICKUP_STATES = [
  "none",
  "rider_assigned",
  "picked_up",
  "delivered",
] as const;

export type StoreOrderView = (typeof STORE_ORDER_VIEWS)[number];
export type StoreOrderFilterView = (typeof STORE_ORDER_FILTER_VIEWS)[number];
export type StorePickupState = (typeof STORE_PICKUP_STATES)[number];

export interface StoreOrderWorkspaceSignals {
  storeViewStatus: StoreOrderView;
  isCancelled: boolean;
  isWaitingCustomer: boolean;
  cancellationReason?: string;
  pickupState: StorePickupState;
  handedOverAt: Date | null;
}

export interface StoreOrderViewCounts {
  all: number;
  new: number;
  in_progress: number;
  ready_for_pickup: number;
  completed: number;
  waiting_customer: number;
  cancelled: number;
  issues: number;
}

const extractCancellationReason = (order: any): string => {
  const history = Array.isArray(order?.statusHistory) ? order.statusHistory : [];
  // Scan forward for the ORIGINAL cancellation entry only and ignore payment/refund notes
  // so internal gateway IDs, webhook eventIds, or admin refund text never leak to stores.
  for (let i = 0; i < history.length; i++) {
    const entry = history[i];
    if (entry?.status !== "cancelled") continue;
    const note = typeof entry.note === "string" ? entry.note.trim() : "";
    if (!note) continue;
    const lower = note.toLowerCase();
    if (lower.startsWith("payment refunded")) continue;
    if (lower === "cancelled by customer") return "Cancelled by customer";
    if (lower.startsWith("cancelled by admin")) return "Cancelled by admin";
    return "Order cancelled";
  }
  return "Order cancelled";
};

/**
 * Single source of truth for store-scoped operational classification.
 * Preserves strict separation between cancelled, waiting_customer, ready_for_pickup,
 * picked_up/completed, in_progress, and new.
 */
export const deriveStoreOrderWorkspaceSignals = (
  order: any,
  storeEntry: any,
): StoreOrderWorkspaceSignals => {
  const orderStatus = order?.orderStatus;
  const deliveryStatus = order?.delivery?.status;
  const storeFulfillmentStatus = storeEntry?.storeFulfillmentStatus;
  const handedOverAt = storeEntry?.handedOverAt ?? null;

  const isCancelled = orderStatus === "cancelled";
  const isDelivered =
    orderStatus === "delivered" ||
    deliveryStatus === "delivered" ||
    storeFulfillmentStatus === "delivered";
  const isPickedUp =
    storeFulfillmentStatus === "picked_up" ||
    Boolean(handedOverAt) ||
    deliveryStatus === "on_the_way";

  let pickupState: StorePickupState = "none";
  if (isCancelled) {
    pickupState = "none";
  } else if (isDelivered) {
    pickupState = "delivered";
  } else if (isPickedUp) {
    pickupState = "picked_up";
  } else if (deliveryStatus === "assigned" || deliveryStatus === "collecting") {
    pickupState = "rider_assigned";
  }

  let storeViewStatus: StoreOrderView;
  if (isCancelled) {
    storeViewStatus = "cancelled";
  } else if (isDelivered || isPickedUp) {
    storeViewStatus = "completed";
  } else if (storeEntry?.status === "rejected") {
    storeViewStatus = "waiting_customer";
  } else if (storeEntry?.status === "ready") {
    storeViewStatus = "ready_for_pickup";
  } else if (storeEntry?.status === "preparing") {
    storeViewStatus = "in_progress";
  } else {
    storeViewStatus = "new";
  }

  return {
    storeViewStatus,
    isCancelled,
    isWaitingCustomer: storeViewStatus === "waiting_customer",
    ...(isCancelled ? { cancellationReason: extractCancellationReason(order) } : {}),
    pickupState,
    handedOverAt,
  };
};

const buildActiveStoreElemMatch = (
  storeId: mongoose.Types.ObjectId,
  status: "pending" | "preparing" | "ready" | "rejected",
) => ({
  orderStatus: { $nin: ["cancelled", "delivered"] },
  "delivery.status": { $nin: ["on_the_way", "delivered"] },
  stores: {
    $elemMatch: {
      storeId,
      status,
      storeFulfillmentStatus: { $nin: ["picked_up", "delivered"] },
      handedOverAt: { $eq: null },
    },
  },
});

/**
 * Builds a MongoDB filter scoped to a single store using $elemMatch so another
 * store's status/handover in a multi-store order never leaks into this store's view.
 */
export const buildStoreViewMatchFilter = (
  storeId: mongoose.Types.ObjectId,
  view?: StoreOrderFilterView,
): Record<string, unknown> => {
  if (!view || view === "all") {
    return { "stores.storeId": storeId };
  }

  switch (view) {
    case "cancelled":
      return {
        "stores.storeId": storeId,
        orderStatus: "cancelled",
      };
    case "completed":
      return {
        "stores.storeId": storeId,
        orderStatus: { $ne: "cancelled" },
        $or: [
          { orderStatus: "delivered" },
          { "delivery.status": { $in: ["on_the_way", "delivered"] } },
          {
            stores: {
              $elemMatch: {
                storeId,
                $or: [
                  { storeFulfillmentStatus: { $in: ["picked_up", "delivered"] } },
                  { handedOverAt: { $type: "date" } },
                ],
              },
            },
          },
        ],
      };
    case "new":
      return buildActiveStoreElemMatch(storeId, "pending");
    case "in_progress":
      return buildActiveStoreElemMatch(storeId, "preparing");
    case "ready_for_pickup":
      return buildActiveStoreElemMatch(storeId, "ready");
    case "waiting_customer":
      return buildActiveStoreElemMatch(storeId, "rejected");
    case "issues":
      return {
        "stores.storeId": storeId,
        $or: [
          { orderStatus: "cancelled" },
          buildActiveStoreElemMatch(storeId, "rejected"),
        ],
      };
    default:
      return { "stores.storeId": storeId };
  }
};

/**
 * Single $facet aggregation returning live operational badge counts for a store.
 * Branch precedence matches deriveStoreOrderWorkspaceSignals 1:1.
 */
export const buildStoreOrderCountsPipeline = (
  storeId: mongoose.Types.ObjectId,
): any[] => [
  { $match: { "stores.storeId": storeId } },
  {
    $project: {
      orderStatus: 1,
      deliveryStatus: "$delivery.status",
      storeEntry: {
        $first: {
          $filter: {
            input: "$stores",
            as: "s",
            cond: { $eq: ["$$s.storeId", storeId] },
          },
        },
      },
    },
  },
  {
    $addFields: {
      storeViewStatus: {
        $switch: {
          branches: [
            {
              case: { $eq: ["$orderStatus", "cancelled"] },
              then: "cancelled",
            },
            {
              case: {
                $or: [
                  { $eq: ["$orderStatus", "delivered"] },
                  { $in: ["$deliveryStatus", ["on_the_way", "delivered"]] },
                  {
                    $in: [
                      "$storeEntry.storeFulfillmentStatus",
                      ["picked_up", "delivered"],
                    ],
                  },
                  { $eq: [{ $type: "$storeEntry.handedOverAt" }, "date"] },
                ],
              },
              then: "completed",
            },
            {
              case: { $eq: ["$storeEntry.status", "rejected"] },
              then: "waiting_customer",
            },
            {
              case: { $eq: ["$storeEntry.status", "ready"] },
              then: "ready_for_pickup",
            },
            {
              case: { $eq: ["$storeEntry.status", "preparing"] },
              then: "in_progress",
            },
          ],
          default: "new",
        },
      },
    },
  },
  {
    $facet: {
      all: [{ $count: "count" }],
      new: [{ $match: { storeViewStatus: "new" } }, { $count: "count" }],
      in_progress: [
        { $match: { storeViewStatus: "in_progress" } },
        { $count: "count" },
      ],
      ready_for_pickup: [
        { $match: { storeViewStatus: "ready_for_pickup" } },
        { $count: "count" },
      ],
      completed: [
        { $match: { storeViewStatus: "completed" } },
        { $count: "count" },
      ],
      waiting_customer: [
        { $match: { storeViewStatus: "waiting_customer" } },
        { $count: "count" },
      ],
      cancelled: [
        { $match: { storeViewStatus: "cancelled" } },
        { $count: "count" },
      ],
    },
  },
];

export const formatStoreOrderCountsFacet = (
  facetRow: Record<string, Array<{ count: number }>> | undefined,
): StoreOrderViewCounts => {
  const read = (key: string) => Number(facetRow?.[key]?.[0]?.count ?? 0);
  const waiting_customer = read("waiting_customer");
  const cancelled = read("cancelled");
  return {
    all: read("all"),
    new: read("new"),
    in_progress: read("in_progress"),
    ready_for_pickup: read("ready_for_pickup"),
    completed: read("completed"),
    waiting_customer,
    cancelled,
    issues: waiting_customer + cancelled,
  };
};
