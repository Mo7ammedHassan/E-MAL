import mongoose from "mongoose";
import Address from "../../address/model/address.model";
import User from "../../auth/models/user.model";
import Cart from "../../cart/models/cart.model";
import { buildOwnerQuery } from "../../../utils/cart-owner.util";
import {
  invalidateProductCache,
  invalidateStoreDashboardCache,
} from "../../../services/cache-invalidation.util";
import { resolveVariantPrice } from "../../products-and-variants/services/resolve-variant-price.util";
import Store from "../../store/models/store.model";
import AppError from "../../../utils/app-error";
import {
  multiplyCurrency,
  roundCurrency,
  sumCurrency,
} from "../../../utils/money.util";
import { mapOrderResponse } from "../../../utils/response-mappers";
import Order, { PaymentMethod } from "../models/order.model";
import {
  buildVariantSnapshot,
  idsEqual,
  toOrderObjectId,
} from "./order-shared.service";
import { applyDerivedOrderStatus } from "./recompute-order-status.service";
import { calculateDeliveryFee } from "./delivery-fee.service";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import { decrementVariantStockOrThrow } from "../../products-and-variants/services/inventory.service";
import jobQueue from "../../../services/job-queue.service";
import { ORDER_NOTIFICATION_EVENTS } from "../../notifications/constants/order-notification.constants";

interface CreateOrderInput {
  userId: mongoose.Types.ObjectId | string;
  addressId: mongoose.Types.ObjectId | string;
  paymentMethod: PaymentMethod;
}

export const createOrder = async (input: CreateOrderInput) => {
  const userId = toOrderObjectId(input.userId, "userId");
  const addressId = toOrderObjectId(input.addressId, "addressId");

  let createdOrder: InstanceType<typeof Order> | null = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      createdOrder = null;

      const user = await User.findOne({
        _id: userId,
        isActive: true,
        deletedAt: null,
      } as any)
        .select("name phoneNumber isEmailVerified")
        .session(session)
        .lean();

      if (!user) {
        throw new AppError("User not found", 404);
      }

      if (!user.isEmailVerified) {
        throw new AppError(
          "Please verify your email address before placing an order",
          403,
        );
      }

      const address = await Address.findOne({ _id: addressId, userId } as any)
        .session(session)
        .lean();
      if (!address) {
        throw new AppError("Address not found", 404);
      }

      // Atomically claim and clear the non-empty cart inside the transaction to
      // prevent concurrent duplicate checkouts. Any subsequent throw rolls back.
      const claimedCart = await Cart.findOneAndUpdate(
        {
          ...buildOwnerQuery({ userId }),
          "items.0": { $exists: true },
        } as any,
        { $set: { items: [] } },
        { returnDocument: "before", session },
      ).lean();

      if (
        !claimedCart ||
        !Array.isArray(claimedCart.items) ||
        claimedCart.items.length === 0
      ) {
        throw new AppError("Cart is empty", 400);
      }

      const productIds = Array.from(
        new Set(claimedCart.items.map((item: any) => String(item.productId))),
      ).map((id) => new mongoose.Types.ObjectId(id));

      const storeIds = Array.from(
        new Set(claimedCart.items.map((item: any) => String(item.storeId))),
      ).map((id) => new mongoose.Types.ObjectId(id));

      const products = await Product.find({
        _id: { $in: productIds },
        isActive: true,
      })
        .session(session)
        .lean();

      const stores = await Store.find({
        _id: { $in: storeIds },
        isActive: true,
        deletedAt: null,
      } as any)
        .select("name floor")
        .session(session)
        .lean();

      const productMap = new Map(
        products.map((product: any) => [String(product._id), product]),
      );
      const storeMap = new Map(
        stores.map((store: any) => [String(store._id), store]),
      );

      const storesById = new Map<string, any>();

      for (const rawItem of claimedCart.items as any[]) {
        const quantity = Number(rawItem.quantity);
        if (!Number.isInteger(quantity) || quantity < 1) {
          throw new AppError("Cart contains an invalid quantity", 400);
        }

        const product = productMap.get(String(rawItem.productId));
        if (!product) {
          throw new AppError("One or more cart products are unavailable", 400);
        }

        if (!idsEqual(product.storeId, rawItem.storeId)) {
          throw new AppError("Cart item store mismatch", 400);
        }

        const variant = Array.isArray(product.variants)
          ? product.variants.find((entry: any) =>
              idsEqual(entry._id, rawItem.variantId),
            )
          : null;

        if (!variant) {
          throw new AppError("One or more cart variants are unavailable", 400);
        }

        const store = storeMap.get(String(rawItem.storeId));
        if (!store) {
          throw new AppError("One or more stores are unavailable", 400);
        }

        const shouldTrack = variant.trackInventory !== false;
        if (shouldTrack) {
          await decrementVariantStockOrThrow(
            {
              productId: product._id as mongoose.Types.ObjectId,
              variantId: variant._id as mongoose.Types.ObjectId,
              quantity,
              productName: product.name,
            },
            session,
          );
        }

        const unitPrice = roundCurrency(resolveVariantPrice(variant));
        const key = String(rawItem.storeId);

        if (!storesById.has(key)) {
          storesById.set(key, {
            storeId: rawItem.storeId,
            storeNameSnapshot: store.name,
            ...(store.floor ? { storeFloorSnapshot: store.floor } : {}),
            status: "pending",
            items: [],
            subtotal: 0,
          });
        }

        storesById.get(key).items.push({
          productId: rawItem.productId,
          variantId: rawItem.variantId,
          productNameSnapshot: product.name,
          variantSnapshot: buildVariantSnapshot(variant),
          quantity,
          unitPrice,
          totalPrice: multiplyCurrency(unitPrice, quantity),
          inventoryDeducted: shouldTrack,
        });
      }

      const storeSlices = Array.from(storesById.values());
      const itemsTotal = sumCurrency(
        storeSlices.flatMap((slice: any) =>
          slice.items.map((item: any) => item.totalPrice),
        ),
      );
      const feeBreakdown = calculateDeliveryFee({
        city: address.city,
        storeCount: storeSlices.length,
        itemsTotal,
      });

      const order = new Order({
        userId,
        buyerSnapshot: {
          name: user.name,
          phone: address.phone,
          address: {
            street: address.street,
            city: address.city,
            distanceMark: address.distanceMark,
          },
        },
        stores: storeSlices,
        missingItems: [],
        orderStatus: "pending",
        payment: {
          method: input.paymentMethod,
          status: "pending",
          processedWebhookEventIds: [],
        },
        delivery: {
          status: "none",
        },
        totals: {
          itemsTotal,
          deliveryFee: feeBreakdown.deliveryFee,
          grandTotal: sumCurrency([itemsTotal, feeBreakdown.deliveryFee]),
        },
        statusHistory: [],
      });

      applyDerivedOrderStatus(order, userId, "Order created");
      await order.save({ session });
      createdOrder = order;
    });
  } finally {
    await session.endSession();
  }

  if (!createdOrder) {
    throw new AppError("Failed to create order", 500);
  }

  const finalOrder = createdOrder as any;
  await invalidateProductCache();
  await Promise.all(
    (finalOrder.stores || []).map((s: any) =>
      invalidateStoreDashboardCache(s.storeId),
    ),
  );

  await jobQueue.enqueue("order.notify", {
    orderId: String(finalOrder._id),
    eventType: ORDER_NOTIFICATION_EVENTS.ORDER_CREATED,
  });

  return mapOrderResponse((createdOrder as InstanceType<typeof Order>).toObject());
};
