import crypto from "crypto";
import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import Wallet, {
  IWallet,
  SYSTEM_WALLET_CODES,
  WalletType,
} from "../models/wallet.model";
import WalletTransaction, {
  WalletBucket,
  WalletTransactionType,
} from "../models/wallet-transaction.model";

const BUCKET_FIELD: Record<
  WalletBucket,
  "pendingBalance" | "availableBalance" | "lockedBalance"
> = {
  pending: "pendingBalance",
  available: "availableBalance",
  locked: "lockedBalance",
};

const SYSTEM_WALLET_DEFS: Array<{
  key: keyof SystemWallets;
  code: string;
  type: WalletType;
  allowNegative: boolean;
}> = [
  {
    key: "externalClearing",
    code: SYSTEM_WALLET_CODES.EXTERNAL_CLEARING,
    type: "external_clearing",
    allowNegative: true,
  },
  {
    key: "escrow",
    code: SYSTEM_WALLET_CODES.ESCROW,
    type: "platform_escrow",
    allowNegative: false,
  },
  {
    key: "commission",
    code: SYSTEM_WALLET_CODES.COMMISSION,
    type: "platform_commission",
    allowNegative: false,
  },
  {
    key: "deliveryFee",
    code: SYSTEM_WALLET_CODES.DELIVERY_FEE,
    type: "platform_delivery_fee",
    allowNegative: false,
  },
];

export interface SystemWallets {
  externalClearing: mongoose.HydratedDocument<IWallet>;
  escrow: mongoose.HydratedDocument<IWallet>;
  commission: mongoose.HydratedDocument<IWallet>;
  deliveryFee: mongoose.HydratedDocument<IWallet>;
}

const upsertWalletSafe = async (
  filter: Record<string, unknown>,
  onInsert: Record<string, unknown>,
  session?: mongoose.ClientSession,
): Promise<mongoose.HydratedDocument<IWallet>> => {
  // Fast read path avoids unnecessary findAndModify writes inside transactions.
  const findQuery = Wallet.findOne(filter as any);
  if (session) {
    findQuery.session(session);
  }
  const existingDoc = await findQuery;
  if (existingDoc) {
    return existingDoc;
  }

  try {
    const doc = await Wallet.findOneAndUpdate(
      filter as any,
      { $setOnInsert: onInsert },
      {
        upsert: true,
        returnDocument: "after",
        setDefaultsOnInsert: true,
        ...(session ? { session } : {}),
      },
    );
    if (!doc) {
      throw new AppError("Failed to initialize wallet", 500);
    }
    return doc;
  } catch (err: any) {
    if (err?.code === 11000 && !session) {
      const existing = await Wallet.findOne(filter as any);
      if (existing) return existing;
    }
    throw err;
  }
};

/**
 * Ensures the 4 platform system wallets exist sequentially on the session.
 */
export const ensureSystemWallets = async (
  session?: mongoose.ClientSession,
): Promise<SystemWallets> => {
  const result = {} as SystemWallets;

  for (const def of SYSTEM_WALLET_DEFS) {
    result[def.key] = await upsertWalletSafe(
      { code: def.code },
      {
        code: def.code,
        type: def.type,
        currency: "EGP",
        pendingBalance: 0,
        availableBalance: 0,
        lockedBalance: 0,
        allowNegative: def.allowNegative,
      },
      session,
    );
  }

  return result;
};

/**
 * Gets or creates the single store wallet for a given storeId.
 */
export const getOrCreateStoreWallet = async (
  storeId: mongoose.Types.ObjectId | string,
  session?: mongoose.ClientSession,
): Promise<mongoose.HydratedDocument<IWallet>> => {
  const sid =
    storeId instanceof mongoose.Types.ObjectId
      ? storeId
      : new mongoose.Types.ObjectId(String(storeId));
  const code = `STORE_${String(sid)}`;

  return upsertWalletSafe(
    { code },
    {
      code,
      type: "store",
      storeId: sid,
      currency: "EGP",
      pendingBalance: 0,
      availableBalance: 0,
      lockedBalance: 0,
      allowNegative: false,
    },
    session,
  );
};

/**
 * Gets or creates the COD cash-in-hand wallet for a fulfillment rider.
 * Positive `availableBalance` represents unsettled physical cash collected by the rider.
 */
export const getOrCreateRiderCodWallet = async (
  riderId: mongoose.Types.ObjectId | string,
  session?: mongoose.ClientSession,
): Promise<mongoose.HydratedDocument<IWallet>> => {
  const rid =
    riderId instanceof mongoose.Types.ObjectId
      ? riderId
      : new mongoose.Types.ObjectId(String(riderId));
  const code = `RIDER_COD_${String(rid)}`;

  return upsertWalletSafe(
    { code },
    {
      code,
      type: "rider_cod",
      userId: rid,
      currency: "EGP",
      pendingBalance: 0,
      availableBalance: 0,
      lockedBalance: 0,
      allowNegative: false,
    },
    session,
  );
};

export interface PostDoubleEntryInput {
  idempotencyKey: string;
  type: WalletTransactionType;
  debitWalletId: mongoose.Types.ObjectId | string;
  debitBucket: WalletBucket;
  creditWalletId: mongoose.Types.ObjectId | string;
  creditBucket: WalletBucket;
  /** Positive integer minor units (piasters). */
  amount: number;
  orderId?: mongoose.Types.ObjectId | string;
  paymentId?: string;
  actorId?: mongoose.Types.ObjectId | string;
  note?: string;
}

export interface PostDoubleEntryResult {
  skipped: boolean;
  journalId?: string;
}

/**
 * Posts an immutable paired double-entry transfer (debit + credit) sharing a
 * `journalId`. Runs all operations sequentially on the provided ClientSession.
 */
export const postDoubleEntryTransfer = async (
  input: PostDoubleEntryInput,
  session: mongoose.ClientSession,
): Promise<PostDoubleEntryResult> => {
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new AppError(
      "Transfer amount must be a positive integer number of minor units",
      400,
    );
  }

  const baseKey = String(input.idempotencyKey || "").trim();
  if (!baseKey) {
    throw new AppError("idempotencyKey is required for ledger entries", 400);
  }

  const debitKey = `${baseKey}:debit`;
  const creditKey = `${baseKey}:credit`;

  const existing = await WalletTransaction.findOne({
    idempotencyKey: debitKey,
  } as any)
    .select("journalId")
    .session(session)
    .lean();

  if (existing) {
    return { skipped: true, journalId: existing.journalId };
  }

  const debitId = new mongoose.Types.ObjectId(String(input.debitWalletId));
  const creditId = new mongoose.Types.ObjectId(String(input.creditWalletId));
  const debitField = BUCKET_FIELD[input.debitBucket];
  const creditField = BUCKET_FIELD[input.creditBucket];
  const isSelfTransfer = String(debitId) === String(creditId);

  if (isSelfTransfer && input.debitBucket === input.creditBucket) {
    throw new AppError(
      "Self-transfer must move funds between distinct wallet buckets",
      400,
    );
  }

  const journalId = crypto.randomUUID();
  let debitBefore: number;
  let debitAfter: number;
  let creditBefore: number;
  let creditAfter: number;

  if (isSelfTransfer) {
    const wallet = await Wallet.findById(debitId).session(session);
    if (!wallet) {
      throw new AppError("Wallet not found", 404);
    }

    debitBefore = wallet[debitField];
    if (!wallet.allowNegative && debitBefore < input.amount) {
      throw new AppError(
        `Insufficient wallet balance in ${wallet.code}.${input.debitBucket}`,
        409,
      );
    }
    debitAfter = debitBefore - input.amount;

    creditBefore = wallet[creditField];
    creditAfter = creditBefore + input.amount;

    wallet[debitField] = debitAfter;
    wallet[creditField] = creditAfter;
    await wallet.save({ session });
  } else {
    const debitWallet = await Wallet.findById(debitId).session(session);
    if (!debitWallet) {
      throw new AppError("Debit wallet not found", 404);
    }

    debitBefore = debitWallet[debitField];
    if (!debitWallet.allowNegative && debitBefore < input.amount) {
      throw new AppError(
        `Insufficient wallet balance in ${debitWallet.code}.${input.debitBucket}`,
        409,
      );
    }
    debitAfter = debitBefore - input.amount;
    debitWallet[debitField] = debitAfter;
    await debitWallet.save({ session });

    const creditWallet = await Wallet.findById(creditId).session(session);
    if (!creditWallet) {
      throw new AppError("Credit wallet not found", 404);
    }

    creditBefore = creditWallet[creditField];
    creditAfter = creditBefore + input.amount;
    creditWallet[creditField] = creditAfter;
    await creditWallet.save({ session });
  }

  const common = {
    journalId,
    type: input.type,
    amount: input.amount,
    ...(input.orderId && {
      orderId: new mongoose.Types.ObjectId(String(input.orderId)),
    }),
    ...(input.paymentId && { paymentId: input.paymentId }),
    ...(input.actorId && {
      actorId: new mongoose.Types.ObjectId(String(input.actorId)),
    }),
    ...(input.note && { note: input.note }),
  };

  await WalletTransaction.create(
    [
      {
        ...common,
        walletId: debitId,
        counterpartyWalletId: creditId,
        idempotencyKey: debitKey,
        direction: "debit",
        bucket: input.debitBucket,
        balanceBefore: debitBefore,
        balanceAfter: debitAfter,
      },
      {
        ...common,
        walletId: creditId,
        counterpartyWalletId: debitId,
        idempotencyKey: creditKey,
        direction: "credit",
        bucket: input.creditBucket,
        balanceBefore: creditBefore,
        balanceAfter: creditAfter,
      },
    ],
    { session, ordered: true },
  );

  return { skipped: false, journalId };
};
