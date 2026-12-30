import mongoose from "mongoose";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import { fromMinorUnits, toMinorUnits } from "../../../utils/money.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import { toObjectId } from "../../../utils/to-object-id.util";
import User from "../../auth/models/user.model";
import Order from "../../order/models/order.model";
import { appendOrderStatusHistory } from "../../order/services/recompute-order-status.service";
import PaymentSplit from "../models/payment-split.model";
import Wallet from "../models/wallet.model";
import {
  ensureSystemWallets,
  getOrCreateRiderCodWallet,
  getOrCreateStoreWallet,
  postDoubleEntryTransfer,
} from "./ledger.service";
import { applyCommissionSnapshotsToOrder } from "./order-settlement.service";

/**
 * Records cash-in-hand liability on the rider's COD wallet when a COD order
 * is delivered. Must run inside the delivery transaction after `order.save()`.
 */
export const recordCodOrderDeliveryLiability = async (params: {
  order: mongoose.HydratedDocument<any>;
  riderId: mongoose.Types.ObjectId | string;
  actorId?: string;
  session: mongoose.ClientSession;
}): Promise<void> => {
  const grandTotalMinor = toMinorUnits(params.order.totals.grandTotal);
  if (grandTotalMinor <= 0) return;

  const orderId = params.order._id;
  const orderIdStr = String(orderId);
  const systemWallets = await ensureSystemWallets(params.session);
  const riderWallet = await getOrCreateRiderCodWallet(
    params.riderId,
    params.session,
  );

  await postDoubleEntryTransfer(
    {
      idempotencyKey: `order:${orderIdStr}:cod_liability`,
      type: "cod_liability",
      debitWalletId: systemWallets.externalClearing._id,
      debitBucket: "available",
      creditWalletId: riderWallet._id,
      creditBucket: "available",
      amount: grandTotalMinor,
      orderId,
      actorId: params.actorId,
      note: `COD cash collected by rider for order ${orderIdStr}`,
    },
    params.session,
  );
};

/**
 * Soft cap check blocking new COD assignments when a rider's unsettled
 * delivered COD cash-in-hand PLUS currently in-flight COD orders reaches
 * or exceeds `DELIVERY_MAX_COD_CASH_IN_HAND` (0 disables the cap).
 */
export const assertRiderWithinCodCashCap = async (
  riderId: mongoose.Types.ObjectId | string,
  options?: {
    additionalAmountMinor?: number;
    session?: mongoose.ClientSession;
  },
): Promise<void> => {
  const capEgp = environment.DELIVERY_MAX_COD_CASH_IN_HAND;
  if (capEgp <= 0) return;

  const rid =
    riderId instanceof mongoose.Types.ObjectId
      ? riderId
      : new mongoose.Types.ObjectId(String(riderId));
  const capMinor = toMinorUnits(capEgp);
  const additionalMinor = Math.max(
    0,
    Math.round(options?.additionalAmountMinor ?? 0),
  );
  const session = options?.session;

  const walletQuery = Wallet.findOne({ code: `RIDER_COD_${String(rid)}` } as any).select(
    "availableBalance",
  );
  if (session) walletQuery.session(session);

  const aggQuery = Order.aggregate([
    {
      $match: {
        "payment.method": "cod",
        "delivery.riderId": rid,
        "delivery.status": { $in: ["assigned", "collecting", "on_the_way"] },
        orderStatus: { $nin: ["cancelled", "delivered"] },
      },
    },
    {
      $group: {
        _id: null,
        totalEgp: { $sum: "$totals.grandTotal" },
      },
    },
  ]);
  if (session) aggQuery.session(session);

  const [wallet, inFlightAgg] = await Promise.all([
    walletQuery.lean(),
    aggQuery,
  ]);

  const deliveredCashMinor = wallet?.availableBalance ?? 0;
  const inFlightMinor = toMinorUnits(inFlightAgg[0]?.totalEgp ?? 0);
  const exceedsCap =
    additionalMinor > 0
      ? deliveredCashMinor + inFlightMinor + additionalMinor > capMinor
      : deliveredCashMinor + inFlightMinor >= capMinor;
  if (exceedsCap) {
    throw new AppError(
      `Rider has reached the maximum unsettled/in-flight COD cash limit (${capEgp} EGP). Settle cash with accounting before accepting new COD orders.`,
      409,
    );
  }
};

/**
 * Lists all riders currently holding unsettled COD cash (`availableBalance > 0`).
 */
export const listRidersUnsettledCod = async (pagination?: PaginationInput) => {
  const { page, limit, skip } = resolvePagination(pagination);
  const filter = { type: "rider_cod", availableBalance: { $gt: 0 } } as any;

  const [wallets, total] = await Promise.all([
    Wallet.find(filter)
      .populate("userId", "name email phoneNumber isActive")
      .sort({ availableBalance: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Wallet.countDocuments(filter),
  ]);

  const riderIds = wallets
    .map((w: any) => w.userId?._id ?? w.userId)
    .filter(Boolean);

  const countAgg = riderIds.length
    ? await Order.aggregate([
        {
          $match: {
            "payment.method": "cod",
            orderStatus: "delivered",
            "payment.codSettlementStatus": "unsettled",
            "delivery.riderId": { $in: riderIds },
          },
        },
        {
          $group: {
            _id: "$delivery.riderId",
            unsettledOrdersCount: { $sum: 1 },
          },
        },
      ])
    : [];

  const countByRider = new Map(
    countAgg.map((row: any) => [String(row._id), row.unsettledOrdersCount]),
  );

  return {
    riders: wallets.map((w: any) => {
      const userObj =
        w.userId && typeof w.userId === "object" && w.userId._id
          ? w.userId
          : null;
      const riderIdStr = String(userObj?._id ?? w.userId);
      return {
        riderId: riderIdStr,
        rider: userObj
          ? {
              _id: userObj._id,
              name: userObj.name,
              email: userObj.email,
              phoneNumber: userObj.phoneNumber,
              isActive: userObj.isActive,
            }
          : null,
        walletCode: w.code,
        unsettledCashMinor: w.availableBalance,
        unsettledCash: fromMinorUnits(w.availableBalance),
        unsettledOrdersCount: countByRider.get(riderIdStr) ?? 0,
        updatedAt: w.updatedAt,
      };
    }),
    ...buildPaginationMeta(total, page, limit),
  };
};

export interface SettleRiderCodInput {
  riderId: string;
  orderIds?: string[];
  actorId: string;
  note?: string;
}

/**
 * Settles collected COD cash from a rider to the platform: clears rider COD
 * liability and distributes funds to store availableBalance (minus commission),
 * platform commission, and platform delivery fee wallets atomically.
 */
export const settleRiderCodCash = async (input: SettleRiderCodInput) => {
  const rid = toObjectId(input.riderId, "riderId");
  const aid = toObjectId(input.actorId, "actorId");
  const uniqueRequestedIds = input.orderIds
    ? Array.from(new Set(input.orderIds)).map((id) =>
        toObjectId(id, "orderId"),
      )
    : undefined;

  let result: {
    riderId: string;
    settledOrderCount: number;
    settledOrderIds: string[];
    totalSettledMinor: number;
    totalSettled: number;
    riderRemainingCodMinor: number;
    riderRemainingCod: number;
  } | null = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      result = null;

      // Use User.findById so accounting can still settle cash for deactivated riders.
      const rider = await User.findById(rid)
        .select("_id")
        .session(session)
        .lean();
      if (!rider) {
        throw new AppError("Rider user not found", 404);
      }

      const orderFilter: Record<string, unknown> = {
        "payment.method": "cod",
        orderStatus: "delivered",
        "payment.codSettlementStatus": "unsettled",
        "delivery.riderId": rid,
      };

      if (uniqueRequestedIds) {
        orderFilter._id = { $in: uniqueRequestedIds };
      }

      const orders = await Order.find(orderFilter as any)
        .sort({ createdAt: 1 })
        .limit(50)
        .session(session);

      if (
        uniqueRequestedIds &&
        orders.length !== uniqueRequestedIds.length
      ) {
        throw new AppError(
          "One or more requested orders are not eligible for COD settlement",
          409,
        );
      }

      if (orders.length === 0) {
        throw new AppError(
          "No unsettled COD orders found for this rider",
          400,
        );
      }

      const systemWallets = await ensureSystemWallets(session);
      const riderWallet = await getOrCreateRiderCodWallet(rid, session);
      const now = new Date();
      let totalSettledMinor = 0;
      const settledOrderIds: string[] = [];

      for (const order of orders) {
        const orderId = order._id;
        const orderIdStr = String(orderId);
        const prepared = await applyCommissionSnapshotsToOrder(order, session);

        order.payment.codSettlementStatus = "settled";
        order.payment.codSettledAt = now;
        order.payment.codSettledBy = aid;
        appendOrderStatusHistory(
          order,
          order.orderStatus,
          aid,
          input.note
            ? `COD settled by accounting (${input.note})`
            : "COD settled by accounting",
        );

        // Save order first so optimisticConcurrency blocks duplicate settlement races.
        await order.save({ session });

        if (prepared.grandTotalMinor > 0) {
          await postDoubleEntryTransfer(
            {
              idempotencyKey: `order:${orderIdStr}:cod_settlement`,
              type: "cod_settlement",
              debitWalletId: riderWallet._id,
              debitBucket: "available",
              creditWalletId: systemWallets.escrow._id,
              creditBucket: "available",
              amount: prepared.grandTotalMinor,
              orderId,
              actorId: aid,
              note: `COD cash handed over to platform for order ${orderIdStr}`,
            },
            session,
          );
        }

        if (prepared.deliveryFeeMinor > 0) {
          await postDoubleEntryTransfer(
            {
              idempotencyKey: `order:${orderIdStr}:delivery_fee`,
              type: "delivery_fee_credit",
              debitWalletId: systemWallets.escrow._id,
              debitBucket: "available",
              creditWalletId: systemWallets.deliveryFee._id,
              creditBucket: "available",
              amount: prepared.deliveryFeeMinor,
              orderId,
              actorId: aid,
              note: `Delivery fee revenue allocated from COD order ${orderIdStr}`,
            },
            session,
          );
        }

        for (const split of prepared.splits) {
          const storeIdStr = String(split.storeId);
          const storeWallet = await getOrCreateStoreWallet(
            split.storeId,
            session,
          );

          const existingSplit = await PaymentSplit.findOne({
            orderId,
            storeId: split.storeId,
          } as any)
            .session(session)
            .lean();

          if (!existingSplit) {
            await PaymentSplit.create(
              [
                {
                  orderId,
                  paymentId: `cod:${orderIdStr}`,
                  storeId: split.storeId,
                  grossAmount: split.grossAmount,
                  commissionRate: split.commissionRate,
                  commissionAmount: split.commissionAmount,
                  netPayoutAmount: split.netPayoutAmount,
                  status: "released",
                  releasedAt: now,
                },
              ],
              { session },
            );
          }

          if (split.commissionAmount > 0) {
            await postDoubleEntryTransfer(
              {
                idempotencyKey: `order:${orderIdStr}:store:${storeIdStr}:commission`,
                type: "commission_deduct",
                debitWalletId: systemWallets.escrow._id,
                debitBucket: "available",
                creditWalletId: systemWallets.commission._id,
                creditBucket: "available",
                amount: split.commissionAmount,
                orderId,
                paymentId: `cod:${orderIdStr}`,
                actorId: aid,
                note: `Platform commission (${split.commissionRate}) from COD order ${orderIdStr}`,
              },
              session,
            );
          }

          if (split.netPayoutAmount > 0) {
            await postDoubleEntryTransfer(
              {
                idempotencyKey: `order:${orderIdStr}:store:${storeIdStr}:cod_net`,
                type: "cod_settlement",
                debitWalletId: systemWallets.escrow._id,
                debitBucket: "available",
                creditWalletId: storeWallet._id,
                creditBucket: "available",
                amount: split.netPayoutAmount,
                orderId,
                paymentId: `cod:${orderIdStr}`,
                actorId: aid,
                note: `Store net credit from settled COD order ${orderIdStr}`,
              },
              session,
            );
          }
        }

        totalSettledMinor += prepared.grandTotalMinor;
        settledOrderIds.push(orderIdStr);
      }

      const freshRiderWallet = await Wallet.findById(riderWallet._id)
        .select("availableBalance")
        .session(session)
        .lean();
      const remainingMinor = freshRiderWallet?.availableBalance ?? 0;

      result = {
        riderId: String(rid),
        settledOrderCount: settledOrderIds.length,
        settledOrderIds,
        totalSettledMinor,
        totalSettled: fromMinorUnits(totalSettledMinor),
        riderRemainingCodMinor: remainingMinor,
        riderRemainingCod: fromMinorUnits(remainingMinor),
      };
    });
  } finally {
    await session.endSession();
  }

  return result!;
};
