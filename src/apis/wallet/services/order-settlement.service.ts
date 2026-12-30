import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import logger from "../../../utils/logger";
import { fromMinorUnits, toMinorUnits } from "../../../utils/money.util";
import Order, { IOrder } from "../../order/models/order.model";
import PaymentSplit from "../models/payment-split.model";
import WalletTransaction from "../models/wallet-transaction.model";
import {
  computeCommissionSplit,
  resolveStoreCommissionRate,
} from "./commission.service";
import {
  ensureSystemWallets,
  getOrCreateStoreWallet,
  postDoubleEntryTransfer,
} from "./ledger.service";

export interface PreparedOrderSplit {
  storeId: mongoose.Types.ObjectId;
  grossAmount: number;
  commissionRate: number;
  commissionAmount: number;
  netPayoutAmount: number;
}

export interface PreparedSettlement {
  grandTotalMinor: number;
  deliveryFeeMinor: number;
  splits: PreparedOrderSplit[];
}

/**
 * Resolves per-store commission rates sequentially, validates the exact
 * minor-unit reconciliation invariant (`sum(storeGross) + deliveryFee === grandTotal`),
 * and snapshots `commissionRate`, `commissionAmount`, and `netStoreAmount` on `order.stores`.
 */
export const applyCommissionSnapshotsToOrder = async (
  order: mongoose.HydratedDocument<IOrder>,
  session: mongoose.ClientSession,
): Promise<PreparedSettlement> => {
  const grandTotalMinor = toMinorUnits(order.totals.grandTotal);
  const deliveryFeeMinor = toMinorUnits(order.totals.deliveryFee ?? 0);
  const splits: PreparedOrderSplit[] = [];
  let storeGrossSum = 0;

  for (const storeSlice of order.stores) {
    const grossMinor = toMinorUnits(storeSlice.subtotal);
    storeGrossSum += grossMinor;

    const rate = await resolveStoreCommissionRate(storeSlice.storeId, session);
    const split = computeCommissionSplit(grossMinor, rate);

    storeSlice.commissionRate = split.commissionRate;
    storeSlice.commissionAmount = fromMinorUnits(split.commissionAmount);
    storeSlice.netStoreAmount = fromMinorUnits(split.netPayoutAmount);

    splits.push({
      storeId: new mongoose.Types.ObjectId(String(storeSlice.storeId)),
      ...split,
    });
  }

  if (storeGrossSum + deliveryFeeMinor !== grandTotalMinor) {
    throw new AppError(
      `Order financial reconciliation mismatch: stores (${storeGrossSum}) + deliveryFee (${deliveryFeeMinor}) !== grandTotal (${grandTotalMinor})`,
      500,
    );
  }

  return { grandTotalMinor, deliveryFeeMinor, splits };
};

/**
 * Posts PaymentSplits and paired double-entry wallet entries for a verified
 * online payment. Must run AFTER `order.save({ session })` so optimistic
 * concurrency guards against concurrent webhook/cancel races before wallet writes.
 */
export const postOnlinePaymentSettlement = async (params: {
  order: mongoose.HydratedDocument<IOrder>;
  paymentId: string;
  prepared: PreparedSettlement;
  actorId?: mongoose.Types.ObjectId | string;
  session: mongoose.ClientSession;
}): Promise<void> => {
  const { order, paymentId, prepared, actorId, session } = params;
  const orderId = order._id;
  const orderIdStr = String(orderId);

  const systemWallets = await ensureSystemWallets(session);

  // 1. Move full customer payment from external clearing -> platform escrow.
  if (prepared.grandTotalMinor > 0) {
    await postDoubleEntryTransfer(
      {
        idempotencyKey: `order:${orderIdStr}:payment_hold`,
        type: "payment_hold",
        debitWalletId: systemWallets.externalClearing._id,
        debitBucket: "available",
        creditWalletId: systemWallets.escrow._id,
        creditBucket: "available",
        amount: prepared.grandTotalMinor,
        orderId,
        paymentId,
        actorId,
        note: `Online payment held in escrow for order ${orderIdStr}`,
      },
      session,
    );
  }

  // 2. Allocate delivery fee revenue from escrow -> platform delivery fee wallet.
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
        paymentId,
        actorId,
        note: `Delivery fee revenue allocated for order ${orderIdStr}`,
      },
      session,
    );
  }

  // 3. Allocate each store slice: commission -> platform commission, net -> store pending.
  for (const split of prepared.splits) {
    const storeIdStr = String(split.storeId);
    const storeWallet = await getOrCreateStoreWallet(split.storeId, session);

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
            paymentId,
            storeId: split.storeId,
            grossAmount: split.grossAmount,
            commissionRate: split.commissionRate,
            commissionAmount: split.commissionAmount,
            netPayoutAmount: split.netPayoutAmount,
            status: "pending",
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
          paymentId,
          actorId,
          note: `Platform commission (${split.commissionRate}) for store ${storeIdStr}`,
        },
        session,
      );
    }

    if (split.netPayoutAmount > 0) {
      await postDoubleEntryTransfer(
        {
          idempotencyKey: `order:${orderIdStr}:store:${storeIdStr}:net`,
          type: "store_credit_pending",
          debitWalletId: systemWallets.escrow._id,
          debitBucket: "available",
          creditWalletId: storeWallet._id,
          creditBucket: "pending",
          amount: split.netPayoutAmount,
          orderId,
          paymentId,
          actorId,
          note: `Pending store credit for order ${orderIdStr}`,
        },
        session,
      );
    }
  }
};

/**
 * Convenience wrapper for direct callers: snapshots commissions, saves order,
 * then posts payment splits and double-entry ledger entries.
 */
export const settleOnlineOrderPayment = async (params: {
  order: mongoose.HydratedDocument<IOrder>;
  paymentId: string;
  actorId?: mongoose.Types.ObjectId | string;
  session: mongoose.ClientSession;
}): Promise<PreparedSettlement> => {
  const prepared = await applyCommissionSnapshotsToOrder(
    params.order,
    params.session,
  );
  await params.order.save({ session: params.session });
  await postOnlinePaymentSettlement({
    ...params,
    prepared,
  });
  return prepared;
};

/**
 * Releases all pending PaymentSplits for a delivered online order from
 * each store's `pendingBalance` to `availableBalance`.
 */
export const releaseOrderSplitsToAvailable = async (params: {
  orderId: mongoose.Types.ObjectId | string;
  actorId?: mongoose.Types.ObjectId | string;
  session: mongoose.ClientSession;
}): Promise<number> => {
  const oid = new mongoose.Types.ObjectId(String(params.orderId));
  const orderIdStr = String(oid);

  const pendingSplits = await PaymentSplit.find({
    orderId: oid,
    status: "pending",
  } as any).session(params.session);

  if (pendingSplits.length === 0) {
    logger.warn(
      { orderId: orderIdStr },
      "[Wallet] No pending PaymentSplits found when releasing delivered online order",
    );
    return 0;
  }

  let releasedCount = 0;

  for (const split of pendingSplits) {
    const storeIdStr = String(split.storeId);
    const storeWallet = await getOrCreateStoreWallet(
      split.storeId,
      params.session,
    );

    if (split.netPayoutAmount > 0) {
      await postDoubleEntryTransfer(
        {
          idempotencyKey: `order:${orderIdStr}:store:${storeIdStr}:release`,
          type: "release_to_available",
          debitWalletId: storeWallet._id,
          debitBucket: "pending",
          creditWalletId: storeWallet._id,
          creditBucket: "available",
          amount: split.netPayoutAmount,
          orderId: oid,
          paymentId: split.paymentId,
          actorId: params.actorId,
          note: `Released to available upon delivery of order ${orderIdStr}`,
        },
        params.session,
      );
    }

    split.status = "released";
    split.releasedAt = new Date();
    await split.save({ session: params.session });
    releasedCount += 1;
  }

  return releasedCount;
};

/**
 * Reverses a settled online order's payment splits, platform commission,
 * delivery fee, and escrow hold via immutable reversing ledger entries.
 */
export const reverseOnlineOrderPayment = async (params: {
  order: mongoose.HydratedDocument<IOrder>;
  paymentId: string;
  actorId?: mongoose.Types.ObjectId | string;
  session: mongoose.ClientSession;
}): Promise<number> => {
  const { order, paymentId, actorId, session } = params;
  const orderId = order._id;
  const orderIdStr = String(orderId);

  // Always check for a late/duplicate capture escrow hold FIRST so refunding
  // a secondary payment never touches the order's primary PaymentSplits.
  const holdTx: any = await WalletTransaction.findOne({
    idempotencyKey: `late_capture:${paymentId}:hold:credit`,
  } as any)
    .session(session)
    .lean();
  if (holdTx) {
    const systemWallets = await ensureSystemWallets(session);
    await postDoubleEntryTransfer(
      {
        idempotencyKey: `late_capture:${paymentId}:refund`,
        type: "refund_debit",
        debitWalletId: systemWallets.escrow._id,
        debitBucket: "available",
        creditWalletId: systemWallets.externalClearing._id,
        creditBucket: "available",
        amount: holdTx.amount,
        orderId,
        paymentId,
        actorId,
        note: `Refund reversal for late-captured payment ${paymentId} on order ${orderIdStr}`,
      },
      session,
    );
    return 1;
  }

  const activeSplits = await PaymentSplit.find({
    orderId,
    paymentId,
    status: { $in: ["pending", "released"] },
  } as any).session(session);

  if (activeSplits.length === 0) {
    return 0;
  }

  // Enforce exact reversal reconciliation before mutating any wallet.
  // Note: reversing a "released" split after Batch 12 payouts are enabled will
  // require a store debt/reserve policy if availableBalance has already been withdrawn.
  const deliveryFeeMinor = toMinorUnits(order.totals.deliveryFee ?? 0);
  const grandTotalMinor = toMinorUnits(order.totals.grandTotal);
  const activeGrossSum = activeSplits.reduce(
    (acc, split) => acc + split.commissionAmount + split.netPayoutAmount,
    0,
  );
  if (
    activeSplits.length !== order.stores.length ||
    activeGrossSum + deliveryFeeMinor !== grandTotalMinor
  ) {
    throw new AppError(
      `Refund reconciliation mismatch for order ${orderIdStr}: splits (${activeSplits.length}/${order.stores.length}), activeGross (${activeGrossSum}) + deliveryFee (${deliveryFeeMinor}) !== grandTotal (${grandTotalMinor})`,
      500,
    );
  }

  const systemWallets = await ensureSystemWallets(session);

  for (const split of activeSplits) {
    const storeIdStr = String(split.storeId);
    const storeWallet = await getOrCreateStoreWallet(split.storeId, session);
    const storeDebitBucket =
      split.status === "pending" ? "pending" : "available";

    if (split.netPayoutAmount > 0) {
      await postDoubleEntryTransfer(
        {
          idempotencyKey: `order:${orderIdStr}:refund:store:${storeIdStr}:net`,
          type: "refund_debit",
          debitWalletId: storeWallet._id,
          debitBucket: storeDebitBucket,
          creditWalletId: systemWallets.escrow._id,
          creditBucket: "available",
          amount: split.netPayoutAmount,
          orderId,
          paymentId,
          actorId,
          note: `Refund reversal for store ${storeIdStr} on order ${orderIdStr}`,
        },
        session,
      );
    }

    if (split.commissionAmount > 0) {
      await postDoubleEntryTransfer(
        {
          idempotencyKey: `order:${orderIdStr}:refund:store:${storeIdStr}:commission`,
          type: "refund_debit",
          debitWalletId: systemWallets.commission._id,
          debitBucket: "available",
          creditWalletId: systemWallets.escrow._id,
          creditBucket: "available",
          amount: split.commissionAmount,
          orderId,
          paymentId,
          actorId,
          note: `Commission refund reversal for store ${storeIdStr} on order ${orderIdStr}`,
        },
        session,
      );
    }

    split.status = "reversed";
    split.reversedAt = new Date();
    await split.save({ session });
  }

  if (deliveryFeeMinor > 0) {
    await postDoubleEntryTransfer(
      {
        idempotencyKey: `order:${orderIdStr}:refund:delivery_fee`,
        type: "refund_debit",
        debitWalletId: systemWallets.deliveryFee._id,
        debitBucket: "available",
        creditWalletId: systemWallets.escrow._id,
        creditBucket: "available",
        amount: deliveryFeeMinor,
        orderId,
        paymentId,
        actorId,
        note: `Delivery fee refund reversal for order ${orderIdStr}`,
      },
      session,
    );
  }

  if (grandTotalMinor > 0) {
    await postDoubleEntryTransfer(
      {
        idempotencyKey: `order:${orderIdStr}:refund:external`,
        type: "refund_debit",
        debitWalletId: systemWallets.escrow._id,
        debitBucket: "available",
        creditWalletId: systemWallets.externalClearing._id,
        creditBucket: "available",
        amount: grandTotalMinor,
        orderId,
        paymentId,
        actorId,
        note: `Customer refund returned to external clearing for order ${orderIdStr}`,
      },
      session,
    );
  }

  return activeSplits.length;
};
