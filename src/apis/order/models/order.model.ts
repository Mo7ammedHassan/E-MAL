import mongoose from "mongoose";
import { multiplyCurrency, roundCurrency, sumCurrency } from "../../../utils/money.util";

const { Schema } = mongoose;

export const STORE_ORDER_STATUSES = [
  "pending",
  "preparing",
  "ready",
  "rejected",
] as const;

export const STORE_FULFILLMENT_STATUSES = [
  "waiting_rider",
  "picked_up",
  "delivered",
] as const;

export const ORDER_STATUSES = [
  "pending",
  "waiting_store_acceptance",
  "preparing",
  "waiting_customer_decision",
  "waiting_payment",
  "ready_for_delivery",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;

export const PAYMENT_METHODS = ["cod", "online"] as const;
export const PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "refund_pending",
  "refunded",
] as const;
export const COD_SETTLEMENT_STATUSES = ["unsettled", "settled"] as const;
export const DELIVERY_STATUSES = [
  "none",
  "assigned",
  "collecting",
  "on_the_way",
  "delivered",
] as const;

export type StoreOrderStatus = (typeof STORE_ORDER_STATUSES)[number];
export type StoreFulfillmentStatus = (typeof STORE_FULFILLMENT_STATUSES)[number];
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type CodSettlementStatus = (typeof COD_SETTLEMENT_STATUSES)[number];
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface IBuyerAddressSnapshot {
  street: string;
  city: string;
  distanceMark: string;
}

export interface IBuyerSnapshot {
  name: string;
  phone: string;
  address: IBuyerAddressSnapshot;
}

export interface IOrderStoreItem {
  _id: mongoose.Types.ObjectId;
  productId: mongoose.Types.ObjectId;
  variantId: mongoose.Types.ObjectId;
  productNameSnapshot: string;
  variantSnapshot: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  inventoryDeducted?: boolean;
}

export interface IOrderStore {
  _id: mongoose.Types.ObjectId;
  storeId: mongoose.Types.ObjectId;
  storeNameSnapshot: string;
  storeFloorSnapshot?: string;
  status: StoreOrderStatus;
  storeFulfillmentStatus?: StoreFulfillmentStatus;
  handedOverAt?: Date;
  handedOverByRiderId?: mongoose.Types.ObjectId;
  rejectionReason?: string;
  items: IOrderStoreItem[];
  subtotal: number;
  commissionRate?: number;
  commissionAmount?: number;
  netStoreAmount?: number;
}

export interface IMissingOrderItem {
  _id: mongoose.Types.ObjectId;
  storeId: mongoose.Types.ObjectId;
  orderItemId: mongoose.Types.ObjectId;
  reason: string;
}

export interface IOrderPayment {
  method: PaymentMethod;
  status: PaymentStatus;
  paidAt?: Date;
  processedWebhookEventIds: string[];
  codSettlementStatus?: CodSettlementStatus;
  codSettledAt?: Date;
  codSettledBy?: mongoose.Types.ObjectId;
  paymentRecordId?: mongoose.Types.ObjectId;
}

export interface IOrderDelivery {
  riderId?: mongoose.Types.ObjectId;
  status: DeliveryStatus;
  assignedAt?: Date;
  collectedAt?: Date;
  startedAt?: Date;
  deliveredAt?: Date;
  confirmationOtpHash?: string;
  confirmationOtpExpiresAt?: Date;
  confirmationOtpAttempts?: number;
  confirmationVerifiedAt?: Date;
  proofPhotoUrl?: string;
  codCashConfirmed?: boolean;
}

export interface IOrderTotals {
  itemsTotal: number;
  deliveryFee: number;
  grandTotal: number;
}

export interface IOrderStatusHistoryEntry {
  status: OrderStatus;
  changedAt: Date;
  actorId?: mongoose.Types.ObjectId;
  note?: string;
}

export interface IOrder {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  buyerSnapshot: IBuyerSnapshot;
  stores: IOrderStore[];
  missingItems: IMissingOrderItem[];
  orderStatus: OrderStatus;
  payment: IOrderPayment;
  delivery: IOrderDelivery;
  totals: IOrderTotals;
  waitingPaymentAt?: Date;
  cancelledAt?: Date;
  statusHistory: IOrderStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const BuyerAddressSnapshotSchema = new Schema<IBuyerAddressSnapshot>(
  {
    street: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      required: true,
      trim: true,
    },
    distanceMark: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: false },
);

const BuyerSnapshotSchema = new Schema<IBuyerSnapshot>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    address: {
      type: BuyerAddressSnapshotSchema,
      required: true,
    },
  },
  { _id: false },
);

const OrderStoreItemSchema = new Schema<IOrderStoreItem>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Product",
    },
    variantId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    productNameSnapshot: {
      type: String,
      required: true,
      trim: true,
    },
    variantSnapshot: {
      type: String,
      required: true,
      trim: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    totalPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    inventoryDeducted: {
      type: Boolean,
      default: false,
    },
  },
  { _id: true },
);

const OrderStoreSchema = new Schema<IOrderStore>(
  {
    storeId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Store",
    },
    storeNameSnapshot: {
      type: String,
      required: true,
      trim: true,
    },
    storeFloorSnapshot: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: STORE_ORDER_STATUSES,
      required: true,
      default: "pending",
    },
    storeFulfillmentStatus: {
      type: String,
      enum: STORE_FULFILLMENT_STATUSES,
      default: "waiting_rider",
    },
    handedOverAt: {
      type: Date,
    },
    handedOverByRiderId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    rejectionReason: {
      type: String,
      trim: true,
    },
    items: {
      type: [OrderStoreItemSchema],
      required: true,
      validate: {
        validator(items: IOrderStoreItem[]) {
          return Array.isArray(items) && items.length > 0;
        },
        message: "Store items are required",
      },
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
    commissionRate: {
      type: Number,
      min: 0,
      max: 1,
    },
    commissionAmount: {
      type: Number,
      min: 0,
    },
    netStoreAmount: {
      type: Number,
      min: 0,
    },
  },
  { _id: true },
);

const MissingOrderItemSchema = new Schema<IMissingOrderItem>(
  {
    storeId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Store",
    },
    orderItemId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: true },
);

const PaymentSchema = new Schema<IOrderPayment>(
  {
    method: {
      type: String,
      enum: PAYMENT_METHODS,
      required: true,
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      required: true,
      default: "pending",
    },
    paidAt: {
      type: Date,
    },
    processedWebhookEventIds: {
      type: [String],
      default: [],
    },
    codSettlementStatus: {
      type: String,
      enum: COD_SETTLEMENT_STATUSES,
    },
    codSettledAt: {
      type: Date,
    },
    codSettledBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    paymentRecordId: {
      type: Schema.Types.ObjectId,
      ref: "Payment",
    },
  },
  { _id: false },
);

const DeliverySchema = new Schema<IOrderDelivery>(
  {
    riderId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    status: {
      type: String,
      enum: DELIVERY_STATUSES,
      required: true,
      default: "none",
    },
    assignedAt: {
      type: Date,
    },
    collectedAt: {
      type: Date,
    },
    startedAt: {
      type: Date,
    },
    deliveredAt: {
      type: Date,
    },
    confirmationOtpHash: {
      type: String,
    },
    confirmationOtpExpiresAt: {
      type: Date,
    },
    confirmationOtpAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    confirmationVerifiedAt: {
      type: Date,
    },
    proofPhotoUrl: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    codCashConfirmed: {
      type: Boolean,
    },
  },
  { _id: false },
);

const TotalsSchema = new Schema<IOrderTotals>(
  {
    itemsTotal: {
      type: Number,
      required: true,
      min: 0,
    },
    deliveryFee: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    grandTotal: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: false },
);

const OrderStatusHistorySchema = new Schema<IOrderStatusHistoryEntry>(
  {
    status: {
      type: String,
      enum: ORDER_STATUSES,
      required: true,
    },
    changedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    note: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

const OrderSchema = new Schema<IOrder>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    buyerSnapshot: {
      type: BuyerSnapshotSchema,
      required: true,
    },
    stores: {
      type: [OrderStoreSchema],
      required: true,
      validate: {
        validator(stores: IOrderStore[]) {
          return Array.isArray(stores) && stores.length > 0;
        },
        message: "Order stores are required",
      },
    },
    missingItems: {
      type: [MissingOrderItemSchema],
      default: [],
    },
    orderStatus: {
      type: String,
      enum: ORDER_STATUSES,
      required: true,
      default: "pending",
    },
    payment: {
      type: PaymentSchema,
      required: true,
    },
    delivery: {
      type: DeliverySchema,
      required: true,
    },
    totals: {
      type: TotalsSchema,
      required: true,
    },
    waitingPaymentAt: {
      type: Date,
    },
    cancelledAt: {
      type: Date,
    },
    statusHistory: {
      type: [OrderStatusHistorySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

OrderSchema.pre("validate", function () {
  const storeSubtotals: number[] = [];

  if (Array.isArray(this.stores)) {
    this.stores.forEach((store) => {
      const itemTotals: number[] = [];

      if (Array.isArray(store.items)) {
        store.items.forEach((item) => {
          const itemTotal = multiplyCurrency(item.unitPrice, item.quantity);
          item.unitPrice = roundCurrency(item.unitPrice);
          item.totalPrice = itemTotal;
          itemTotals.push(itemTotal);
        });
      }

      const subtotal = sumCurrency(itemTotals);
      store.subtotal = subtotal;

      if (store.status !== "rejected") {
        store.rejectionReason = undefined;
      }

      storeSubtotals.push(subtotal);
    });
  }

  if (!this.totals) {
    this.totals = {
      itemsTotal: 0,
      deliveryFee: 0,
      grandTotal: 0,
    };
  }

  this.totals.itemsTotal = sumCurrency(storeSubtotals);
  this.totals.deliveryFee = roundCurrency(this.totals.deliveryFee ?? 0);
  this.totals.grandTotal = sumCurrency([
    this.totals.itemsTotal,
    this.totals.deliveryFee,
  ]);
});

OrderSchema.index({ userId: 1, createdAt: -1, _id: -1 });
OrderSchema.index({ "stores.storeId": 1, createdAt: -1, _id: -1 });
OrderSchema.index({ "stores.storeId": 1, orderStatus: 1, createdAt: -1, _id: -1 });
OrderSchema.index({ orderStatus: 1, createdAt: -1, _id: -1 });
OrderSchema.index({ orderStatus: 1, waitingPaymentAt: 1 });
OrderSchema.index({ orderStatus: 1, "delivery.status": 1, createdAt: -1, _id: -1 });
OrderSchema.index({ "delivery.riderId": 1, "delivery.status": 1 });
OrderSchema.index({ "delivery.riderId": 1, orderStatus: 1, createdAt: -1, _id: -1 });
OrderSchema.index({
  "payment.method": 1,
  "payment.codSettlementStatus": 1,
  "delivery.riderId": 1,
});

const Order = mongoose.model<IOrder>("Order", OrderSchema);

export default Order;
