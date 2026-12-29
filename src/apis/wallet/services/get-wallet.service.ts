import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import { fromMinorUnits } from "../../../utils/money.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import { toObjectId } from "../../../utils/to-object-id.util";
import { Role } from "../../auth/models/user.model";
import Store from "../../store/models/store.model";
import { ensureStoreForOwnerLean } from "../../store/products/services/shared/ensure-store-for-owner.util";
import Wallet, {
  SYSTEM_WALLET_CODES,
  WalletType,
} from "../models/wallet.model";
import WalletTransaction from "../models/wallet-transaction.model";
import PaymentSplit from "../models/payment-split.model";

const emptyWalletView = (
  code: string,
  type: WalletType,
  storeId: mongoose.Types.ObjectId | null = null,
) => ({
  _id: null,
  type,
  code,
  storeId,
  currency: "EGP",
  pendingBalanceMinor: 0,
  pendingBalance: 0,
  availableBalanceMinor: 0,
  availableBalance: 0,
  lockedBalanceMinor: 0,
  lockedBalance: 0,
  updatedAt: null,
});

const formatWallet = (wallet: any) => ({
  _id: wallet._id,
  type: wallet.type,
  code: wallet.code,
  storeId: wallet.storeId ?? null,
  currency: wallet.currency,
  pendingBalanceMinor: wallet.pendingBalance,
  pendingBalance: fromMinorUnits(wallet.pendingBalance),
  availableBalanceMinor: wallet.availableBalance,
  availableBalance: fromMinorUnits(wallet.availableBalance),
  lockedBalanceMinor: wallet.lockedBalance,
  lockedBalance: fromMinorUnits(wallet.lockedBalance),
  updatedAt: wallet.updatedAt,
});

const formatTransaction = (tx: any, includeInternalMeta: boolean) => ({
  _id: tx._id,
  journalId: tx.journalId,
  walletId: tx.walletId,
  ...(includeInternalMeta && {
    counterpartyWalletId: tx.counterpartyWalletId,
    actorId: tx.actorId ?? null,
  }),
  orderId: tx.orderId ?? null,
  paymentId: tx.paymentId ?? null,
  type: tx.type,
  direction: tx.direction,
  bucket: tx.bucket,
  amountMinor: tx.amount,
  amount: fromMinorUnits(tx.amount),
  balanceBeforeMinor: tx.balanceBefore,
  balanceBefore: fromMinorUnits(tx.balanceBefore),
  balanceAfterMinor: tx.balanceAfter,
  balanceAfter: fromMinorUnits(tx.balanceAfter),
  note: tx.note ?? null,
  createdAt: tx.createdAt,
});

const formatSplit = (split: any) => ({
  _id: split._id,
  orderId: split.orderId,
  paymentId: split.paymentId,
  storeId: split.storeId,
  grossAmountMinor: split.grossAmount,
  grossAmount: fromMinorUnits(split.grossAmount),
  commissionRate: split.commissionRate,
  commissionAmountMinor: split.commissionAmount,
  commissionAmount: fromMinorUnits(split.commissionAmount),
  netPayoutAmountMinor: split.netPayoutAmount,
  netPayoutAmount: fromMinorUnits(split.netPayoutAmount),
  status: split.status,
  releasedAt: split.releasedAt ?? null,
  reversedAt: split.reversedAt ?? null,
  createdAt: split.createdAt,
  updatedAt: split.updatedAt,
});

const authorizeStoreWalletAccess = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
): Promise<mongoose.Types.ObjectId> => {
  const sid = toObjectId(storeId, "storeId");

  if (requesterRole === Role.ADMIN || requesterRole === Role.ACCOUNTING) {
    // Use raw collection read so ADMIN/ACCOUNTING can reconcile soft-deleted stores.
    const exists = await Store.collection.findOne(
      { _id: sid },
      { projection: { _id: 1 } },
    );
    if (!exists) {
      throw new AppError("Store not found", 404);
    }
    return sid;
  }

  const ensured = await ensureStoreForOwnerLean(
    storeId,
    requesterId as any,
    requesterRole,
  );
  return ensured.sid;
};

export const getStoreWalletSummary = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
) => {
  const sid = await authorizeStoreWalletAccess(
    storeId,
    requesterId,
    requesterRole,
  );
  const code = `STORE_${String(sid)}`;

  const [wallet, pendingSplitsCount, releasedSplitsCount, reversedSplitsCount] =
    await Promise.all([
      Wallet.findOne({ code } as any).lean(),
      PaymentSplit.countDocuments({ storeId: sid, status: "pending" } as any),
      PaymentSplit.countDocuments({ storeId: sid, status: "released" } as any),
      PaymentSplit.countDocuments({ storeId: sid, status: "reversed" } as any),
    ]);

  return {
    wallet: wallet ? formatWallet(wallet) : emptyWalletView(code, "store", sid),
    splits: {
      pendingCount: pendingSplitsCount,
      releasedCount: releasedSplitsCount,
      reversedCount: reversedSplitsCount,
    },
  };
};

export const getStoreWalletTransactions = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
  pagination?: PaginationInput,
) => {
  const sid = await authorizeStoreWalletAccess(
    storeId,
    requesterId,
    requesterRole,
  );
  const { page, limit, skip } = resolvePagination(pagination);
  const code = `STORE_${String(sid)}`;
  const wallet = await Wallet.findOne({ code } as any).select("_id").lean();

  if (!wallet) {
    return {
      transactions: [],
      ...buildPaginationMeta(0, page, limit),
    };
  }

  const filter = { walletId: wallet._id } as any;
  const includeInternalMeta =
    requesterRole === Role.ADMIN || requesterRole === Role.ACCOUNTING;

  const [transactions, total] = await Promise.all([
    WalletTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    WalletTransaction.countDocuments(filter),
  ]);

  return {
    transactions: transactions.map((tx) =>
      formatTransaction(tx, includeInternalMeta),
    ),
    ...buildPaginationMeta(total, page, limit),
  };
};

export const getStorePaymentSplits = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
  pagination?: PaginationInput,
) => {
  const sid = await authorizeStoreWalletAccess(
    storeId,
    requesterId,
    requesterRole,
  );
  const { page, limit, skip } = resolvePagination(pagination);
  const filter = { storeId: sid } as any;

  const [splits, total] = await Promise.all([
    PaymentSplit.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PaymentSplit.countDocuments(filter),
  ]);

  return {
    splits: splits.map(formatSplit),
    ...buildPaginationMeta(total, page, limit),
  };
};

export const getPlatformWalletOverview = async () => {
  const systemCodes = Object.values(SYSTEM_WALLET_CODES);

  const [systemWalletDocs, storeAgg, allWalletsAgg, ledgerAgg] =
    await Promise.all([
      Wallet.find({ code: { $in: systemCodes } } as any).lean(),
      Wallet.aggregate([
        { $match: { type: "store" } },
        {
          $group: {
            _id: null,
            pending: { $sum: "$pendingBalance" },
            available: { $sum: "$availableBalance" },
            locked: { $sum: "$lockedBalance" },
          },
        },
      ]),
      Wallet.aggregate([
        {
          $group: {
            _id: null,
            totalNet: {
              $sum: {
                $add: [
                  "$pendingBalance",
                  "$availableBalance",
                  "$lockedBalance",
                ],
              },
            },
          },
        },
      ]),
      WalletTransaction.aggregate([
        {
          $group: {
            _id: "$direction",
            total: { $sum: "$amount" },
          },
        },
      ]),
    ]);

  const byCode = new Map(
    systemWalletDocs.map((w: any) => [w.code, formatWallet(w)]),
  );

  const storeTotals = storeAgg[0] || { pending: 0, available: 0, locked: 0 };
  const totalWalletsNetMinor = allWalletsAgg[0]?.totalNet ?? 0;
  const totalDebitsMinor =
    ledgerAgg.find((row: any) => row._id === "debit")?.total ?? 0;
  const totalCreditsMinor =
    ledgerAgg.find((row: any) => row._id === "credit")?.total ?? 0;

  return {
    platformWallets: {
      externalClearing:
        byCode.get(SYSTEM_WALLET_CODES.EXTERNAL_CLEARING) ??
        emptyWalletView(
          SYSTEM_WALLET_CODES.EXTERNAL_CLEARING,
          "external_clearing",
        ),
      escrow:
        byCode.get(SYSTEM_WALLET_CODES.ESCROW) ??
        emptyWalletView(SYSTEM_WALLET_CODES.ESCROW, "platform_escrow"),
      commission:
        byCode.get(SYSTEM_WALLET_CODES.COMMISSION) ??
        emptyWalletView(SYSTEM_WALLET_CODES.COMMISSION, "platform_commission"),
      deliveryFee:
        byCode.get(SYSTEM_WALLET_CODES.DELIVERY_FEE) ??
        emptyWalletView(
          SYSTEM_WALLET_CODES.DELIVERY_FEE,
          "platform_delivery_fee",
        ),
    },
    storeLiabilities: {
      pendingMinor: storeTotals.pending,
      pending: fromMinorUnits(storeTotals.pending),
      availableMinor: storeTotals.available,
      available: fromMinorUnits(storeTotals.available),
      lockedMinor: storeTotals.locked,
      locked: fromMinorUnits(storeTotals.locked),
    },
    ledgerInvariant: {
      totalDebitsMinor,
      totalCreditsMinor,
      totalWalletsNetMinor,
      isBalanced:
        totalDebitsMinor === totalCreditsMinor && totalWalletsNetMinor === 0,
    },
  };
};
