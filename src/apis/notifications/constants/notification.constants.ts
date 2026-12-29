export const NotificationEvent = {
  order_created: "order_created",
  order_ready: "order_ready",
  order_cancelled: "order_cancelled",
  missing_items: "missing_items",
  payment_required: "payment_required",
  payment_success: "payment_success",
  payment_failed: "payment_failed",
  delivery_assigned: "delivery_assigned",
  out_for_delivery: "out_for_delivery",
  order_delivered: "order_delivered",
} as const;

export type NotificationEventType =
  (typeof NotificationEvent)[keyof typeof NotificationEvent];

export const NotificationEntityType = {
  order: "order",
  payment: "payment",
  delivery: "delivery",
} as const;

export type NotificationEntityType =
  (typeof NotificationEntityType)[keyof typeof NotificationEntityType];
