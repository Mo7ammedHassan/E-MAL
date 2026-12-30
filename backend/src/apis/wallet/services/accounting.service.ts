import AppError from "../../../utils/app-error";
import { fromMinorUnits } from "../../../utils/money.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import { toObjectId } from "../../../utils/to-object-id.util";
import Order from "../../order/models/order.model";
import PayoutRequest from "../models/payout-request.model";
import Wallet from "../models/wallet.model";
import WalletTransaction, {
  WALLET_TRANSACTION_TYPES,
  WalletTransactionType,
} from "../models/wallet-transaction.model";
import { getPlatformWalletOverview } from "./get-wallet.service";

const MAX_CSV_EXPORT_ROWS = 1000;

export interface AccountingLedgerFilters {
  type?: string;
  walletId?: string;
  orderId?: string;
  from?: string;
  to?: string;
}

const buildLedgerQuery = (
  filters: AccountingLedgerFilters,
): Record<string, unknown> => {
  const query: Record<string, unknown> = {};

  if (filters.type) {
    if (
      !WALLET_TRANSACTION_TYPES.includes(
        filters.type as WalletTransactionType,
      )
    ) {
      throw new AppError("Invalid ledger transaction type", 400);
    }
    query.type = filters.type;
  }

  if (filters.walletId) {
    query.walletId = toObjectId(filters.walletId, "walletId");
  }

  if (filters.orderId) {
    query.orderId = toObjectId(filters.orderId, "orderId");
  }

  if (filters.from || filters.to) {
    const createdAt: Record<string, Date> = {};
    if (filters.from) {
      const fromDate = new Date(filters.from);
      if (Number.isNaN(fromDate.getTime())) {
        throw new AppError("Invalid 'from' date parameter", 400);
      }
      createdAt.$gte = fromDate;
    }
    if (filters.to) {
      const toDate = new Date(filters.to);
      if (Number.isNaN(toDate.getTime())) {
        throw new AppError("Invalid 'to' date parameter", 400);
      }
      createdAt.$lte = toDate;
    }
    query.createdAt = createdAt;
  }

  return query;
};

/**
 * Neutralizes CSV formula injection (Excel/Sheets) by prefixing dangerous
 * leading characters with a single quote, then properly quoting RFC-4180 cells.
 */
export const escapeCsvCell = (raw: unknown): string => {
  let str = raw === null || raw === undefined ? "" : String(raw);
  if (/^(?:\s*[=+\-@]|[\t\r])/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const formatLedgerRow = (tx: any) => {
  const walletObj =
    tx.walletId && typeof tx.walletId === "object" ? tx.walletId : null;
  const counterpartyObj =
    tx.counterpartyWalletId && typeof tx.counterpartyWalletId === "object"
      ? tx.counterpartyWalletId
      : null;

  return {
    _id: tx._id,
    journalId: tx.journalId,
    type: tx.type,
    direction: tx.direction,
    bucket: tx.bucket,
    walletId: walletObj?._id ?? tx.walletId,
    walletCode: walletObj?.code ?? null,
    counterpartyWalletId: counterpartyObj?._id ?? tx.counterpartyWalletId,
    counterpartyCode: counterpartyObj?.code ?? null,
    orderId: tx.orderId ?? null,
    paymentId: tx.paymentId ?? null,
    amountMinor: tx.amount,
    amount: fromMinorUnits(tx.amount),
    balanceBeforeMinor: tx.balanceBefore,
    balanceBefore: fromMinorUnits(tx.balanceBefore),
    balanceAfterMinor: tx.balanceAfter,
    balanceAfter: fromMinorUnits(tx.balanceAfter),
    actorId: tx.actorId ?? null,
    note: tx.note ?? null,
    createdAt: tx.createdAt,
  };
};

export const getAccountingDashboard = async () => {
  const [platformOverview, payoutAgg, codWalletAgg, unsettledCodOrdersCount] =
    await Promise.all([
      getPlatformWalletOverview(),
      PayoutRequest.aggregate([
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            totalMinor: { $sum: "$amountMinor" },
          },
        },
      ]),
      Wallet.aggregate([
        { $match: { type: "rider_cod", availableBalance: { $gt: 0 } } },
        {
          $group: {
            _id: null,
            ridersCount: { $sum: 1 },
            totalCashMinor: { $sum: "$availableBalance" },
          },
        },
      ]),
      Order.countDocuments({
        "payment.method": "cod",
        orderStatus: "delivered",
        "payment.codSettlementStatus": "unsettled",
      } as any),
    ]);

  const byStatus = new Map(
    payoutAgg.map((row: any) => [
      row._id,
      { count: row.count, totalMinor: row.totalMinor },
    ]),
  );

  const statFor = (status: string) => {
    const entry = byStatus.get(status) || { count: 0, totalMinor: 0 };
    return {
      count: entry.count,
      totalMinor: entry.totalMinor,
      total: fromMinorUnits(entry.totalMinor),
    };
  };

  const codTotals = codWalletAgg[0] || { ridersCount: 0, totalCashMinor: 0 };

  return {
    ...platformOverview,
    payouts: {
      pending: statFor("pending"),
      approved: statFor("approved"),
      paid: statFor("paid"),
      rejected: statFor("rejected"),
    },
    cod: {
      ridersWithCashCount: codTotals.ridersCount,
      unsettledOrdersCount: unsettledCodOrdersCount,
      unsettledCashMinor: codTotals.totalCashMinor,
      unsettledCash: fromMinorUnits(codTotals.totalCashMinor),
    },
  };
};

export const getAccountingLedger = async (
  filters: AccountingLedgerFilters,
  pagination?: PaginationInput,
) => {
  const query = buildLedgerQuery(filters);
  const { page, limit, skip } = resolvePagination(pagination);

  const [rows, total] = await Promise.all([
    WalletTransaction.find(query as any)
      .populate("walletId", "code type")
      .populate("counterpartyWalletId", "code type")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    WalletTransaction.countDocuments(query as any),
  ]);

  return {
    transactions: rows.map(formatLedgerRow),
    ...buildPaginationMeta(total, page, limit),
  };
};

export const exportAccountingLedgerCsv = async (
  filters: AccountingLedgerFilters,
): Promise<{ csv: string; truncated: boolean }> => {
  const query = buildLedgerQuery(filters);
  const fetched = await WalletTransaction.find(query as any)
    .populate("walletId", "code type")
    .populate("counterpartyWalletId", "code type")
    .sort({ createdAt: -1 })
    .limit(MAX_CSV_EXPORT_ROWS + 1)
    .lean();

  const truncated = fetched.length > MAX_CSV_EXPORT_ROWS;
  const rows = truncated ? fetched.slice(0, MAX_CSV_EXPORT_ROWS) : fetched;

  const headers = [
    "createdAt",
    "journalId",
    "type",
    "direction",
    "bucket",
    "walletCode",
    "counterpartyCode",
    "orderId",
    "paymentId",
    "amountEGP",
    "amountMinor",
    "balanceBeforeMinor",
    "balanceAfterMinor",
    "note",
  ];

  const lines = [headers.join(",")];
  for (const raw of rows) {
    const row = formatLedgerRow(raw);
    lines.push(
      [
        row.createdAt ? new Date(row.createdAt).toISOString() : "",
        row.journalId,
        row.type,
        row.direction,
        row.bucket,
        row.walletCode ?? "",
        row.counterpartyCode ?? "",
        row.orderId ?? "",
        row.paymentId ?? "",
        row.amount,
        row.amountMinor,
        row.balanceBeforeMinor,
        row.balanceAfterMinor,
        row.note ?? "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  return {
    csv: lines.join("\n"),
    truncated,
  };
};
