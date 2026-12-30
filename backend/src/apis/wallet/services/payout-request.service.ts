import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import { fromMinorUnits, toMinorUnits } from "../../../utils/money.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import { toObjectId } from "../../../utils/to-object-id.util";
import { Role } from "../../auth/models/user.model";
import Store from "../../store/models/store.model";
import {
  ensureStoreForOwner,
  ensureStoreForOwnerLean,
} from "../../store/products/services/shared/ensure-store-for-owner.util";
import PayoutMethod, {
  maskAccountReference,
} from "../models/payout-method.model";
import PayoutRequest, {
  PAYOUT_REQUEST_STATUSES,
  PayoutRequestStatus,
} from "../models/payout-request.model";
import { CreatePayoutRequestInput } from "../validations/payout.validation";
import {
  ensureSystemWallets,
  getOrCreateStoreWallet,
  postDoubleEntryTransfer,
} from "./ledger.service";

export const formatPayoutRequest = (
  doc: any,
  includeFullReference: boolean,
) => {
  const snapshot = doc.payoutMethodSnapshot || {};
  const storePopulated =
    doc.storeId && typeof doc.storeId === "object" && doc.storeId._id;

  return {
    _id: doc._id,
    store: storePopulated
      ? { _id: doc.storeId._id, name: doc.storeId.name }
      : undefined,
    storeId: storePopulated ? doc.storeId._id : doc.storeId,
    requestedBy: doc.requestedBy,
    payoutMethodId: doc.payoutMethodId,
    payoutMethodSnapshot: {
      type: snapshot.type,
      accountName: snapshot.accountName,
      maskedReference: snapshot.maskedReference,
      ...(includeFullReference && {
        accountReference: snapshot.accountReference,
      }),
    },
    amountMinor: doc.amountMinor,
    amount: fromMinorUnits(doc.amountMinor),
    currency: doc.currency,
    status: doc.status,
    reviewedBy: doc.reviewedBy ?? null,
    reviewedAt: doc.reviewedAt ?? null,
    rejectionReason: doc.rejectionReason ?? null,
    paidBy: doc.paidBy ?? null,
    paidAt: doc.paidAt ?? null,
    transferReference: doc.transferReference ?? null,
    paidNote: doc.paidNote ?? null,
    note: doc.note ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

export const createStorePayoutRequest = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole: Role | undefined,
  input: CreatePayoutRequestInput,
) => {
  const { sid } = await ensureStoreForOwner(
    storeId,
    requesterId as any,
    requesterRole,
  );
  const methodId = toObjectId(input.payoutMethodId, "payoutMethodId");
  const amountMinor = toMinorUnits(input.amount);
  const uid = toObjectId(String(requesterId), "userId");

  let createdPayout: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      createdPayout = null;

      const method = await PayoutMethod.findOne({
        _id: methodId,
        storeId: sid,
        isActive: true,
      } as any)
        .session(session)
        .lean();

      if (!method) {
        throw new AppError("Active payout method not found for this store", 404);
      }

      const storeWallet = await getOrCreateStoreWallet(sid, session);
      const payoutId = new mongoose.Types.ObjectId();

      // Atomically lock availableBalance -> lockedBalance (throws 409 if insufficient).
      await postDoubleEntryTransfer(
        {
          idempotencyKey: `payout:${String(payoutId)}:hold`,
          type: "payout_hold",
          debitWalletId: storeWallet._id,
          debitBucket: "available",
          creditWalletId: storeWallet._id,
          creditBucket: "locked",
          amount: amountMinor,
          actorId: uid,
          note: `Payout request hold (${String(payoutId)})`,
        },
        session,
      );

      const [payout] = await PayoutRequest.create(
        [
          {
            _id: payoutId,
            storeId: sid,
            requestedBy: uid,
            payoutMethodId: method._id,
            payoutMethodSnapshot: {
              type: method.type,
              accountName: method.accountName,
              accountReference: method.accountReference,
              maskedReference: maskAccountReference(method.accountReference),
            },
            amountMinor,
            currency: "EGP",
            status: "pending",
            ...(input.note && { note: input.note }),
          },
        ],
        { session },
      );

      createdPayout = payout;
    });
  } finally {
    await session.endSession();
  }

  return formatPayoutRequest(createdPayout, false);
};

export const listStorePayoutRequests = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
  pagination?: PaginationInput,
) => {
  const sid = toObjectId(storeId, "storeId");
  const isPrivileged =
    requesterRole === Role.ADMIN || requesterRole === Role.ACCOUNTING;

  if (isPrivileged) {
    const exists = await Store.collection.findOne(
      { _id: sid },
      { projection: { _id: 1 } },
    );
    if (!exists) throw new AppError("Store not found", 404);
  } else {
    await ensureStoreForOwnerLean(storeId, requesterId as any, requesterRole);
  }

  const { page, limit, skip } = resolvePagination(pagination);
  const filter = { storeId: sid } as any;

  const [payouts, total] = await Promise.all([
    PayoutRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PayoutRequest.countDocuments(filter),
  ]);

  return {
    payouts: payouts.map((doc) => formatPayoutRequest(doc, isPrivileged)),
    ...buildPaginationMeta(total, page, limit),
  };
};

export const listAccountingPayoutRequests = async (
  filters: { status?: string; storeId?: string },
  pagination?: PaginationInput,
) => {
  const query: Record<string, unknown> = {};

  if (filters.status) {
    if (
      !PAYOUT_REQUEST_STATUSES.includes(filters.status as PayoutRequestStatus)
    ) {
      throw new AppError("Invalid payout status filter", 400);
    }
    query.status = filters.status;
  }

  if (filters.storeId) {
    query.storeId = toObjectId(filters.storeId, "storeId");
  }

  const { page, limit, skip } = resolvePagination(pagination);

  const [payouts, total] = await Promise.all([
    PayoutRequest.find(query as any)
      .populate("storeId", "name")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PayoutRequest.countDocuments(query as any),
  ]);

  return {
    payouts: payouts.map((doc) => formatPayoutRequest(doc, true)),
    ...buildPaginationMeta(total, page, limit),
  };
};

export const approvePayoutRequest = async (
  payoutId: string,
  actorId: mongoose.ObjectId | string,
) => {
  const pid = toObjectId(payoutId, "payoutId");
  const aid = toObjectId(String(actorId), "actorId");

  const payout = await PayoutRequest.findById(pid);
  if (!payout) {
    throw new AppError("Payout request not found", 404);
  }

  if (payout.status !== "pending") {
    throw new AppError(
      `Cannot approve payout request in status ${payout.status}`,
      409,
    );
  }

  payout.status = "approved";
  payout.reviewedBy = aid;
  payout.reviewedAt = new Date();
  await payout.save();

  return formatPayoutRequest(payout, true);
};

export const rejectPayoutRequest = async (
  payoutId: string,
  actorId: mongoose.ObjectId | string,
  rejectionReason: string,
) => {
  const pid = toObjectId(payoutId, "payoutId");
  const aid = toObjectId(String(actorId), "actorId");

  let savedPayout: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      savedPayout = null;

      const payout = await PayoutRequest.findById(pid).session(session);
      if (!payout) {
        throw new AppError("Payout request not found", 404);
      }

      if (!["pending", "approved"].includes(payout.status)) {
        throw new AppError(
          `Cannot reject payout request in status ${payout.status}`,
          409,
        );
      }

      payout.status = "rejected";
      payout.rejectionReason = rejectionReason.trim();
      payout.reviewedBy = aid;
      payout.reviewedAt = new Date();

      // Save first so optimisticConcurrency guards against concurrent approve/reject/pay.
      await payout.save({ session });

      const storeWallet = await getOrCreateStoreWallet(payout.storeId, session);
      await postDoubleEntryTransfer(
        {
          idempotencyKey: `payout:${String(payout._id)}:reject_release`,
          type: "release_to_available",
          debitWalletId: storeWallet._id,
          debitBucket: "locked",
          creditWalletId: storeWallet._id,
          creditBucket: "available",
          amount: payout.amountMinor,
          actorId: aid,
          note: `Payout rejected: ${payout.rejectionReason}`,
        },
        session,
      );

      savedPayout = payout;
    });
  } finally {
    await session.endSession();
  }

  return formatPayoutRequest(savedPayout, true);
};

export const markPayoutRequestPaid = async (
  payoutId: string,
  actorId: mongoose.ObjectId | string,
  transferReference: string,
  note?: string,
) => {
  const pid = toObjectId(payoutId, "payoutId");
  const aid = toObjectId(String(actorId), "actorId");
  const ref = transferReference.trim();

  let savedPayout: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      savedPayout = null;

      const payout = await PayoutRequest.findById(pid).session(session);
      if (!payout) {
        throw new AppError("Payout request not found", 404);
      }

      if (payout.status !== "approved") {
        throw new AppError(
          "Payout request must be approved before marking as paid",
          409,
        );
      }

      payout.status = "paid";
      payout.transferReference = ref;
      payout.paidBy = aid;
      payout.paidAt = new Date();
      if (note) {
        payout.paidNote = note.trim();
      }

      // Save first so optimisticConcurrency guards against concurrent pay/reject races.
      await payout.save({ session });

      const systemWallets = await ensureSystemWallets(session);
      const storeWallet = await getOrCreateStoreWallet(payout.storeId, session);

      await postDoubleEntryTransfer(
        {
          idempotencyKey: `payout:${String(payout._id)}:paid`,
          type: "payout_completed",
          debitWalletId: storeWallet._id,
          debitBucket: "locked",
          creditWalletId: systemWallets.externalClearing._id,
          creditBucket: "available",
          amount: payout.amountMinor,
          paymentId: ref,
          actorId: aid,
          note: `Payout paid out (${ref})`,
        },
        session,
      );

      savedPayout = payout;
    });
  } finally {
    await session.endSession();
  }

  return formatPayoutRequest(savedPayout, true);
};
