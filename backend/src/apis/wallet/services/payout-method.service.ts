import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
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
import {
  CreatePayoutMethodInput,
  normalizeAndValidateAccountReference,
  UpdatePayoutMethodInput,
} from "../validations/payout.validation";

export const MAX_PAYOUT_METHODS_PER_STORE = 10;

const formatPayoutMethodMasked = (doc: any) => ({
  _id: doc._id,
  storeId: doc.storeId,
  type: doc.type,
  accountName: doc.accountName,
  maskedReference: maskAccountReference(doc.accountReference),
  isActive: doc.isActive,
  isDefault: doc.isDefault,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const authorizeRead = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
) => {
  const sid = toObjectId(storeId, "storeId");
  if (requesterRole === Role.ADMIN || requesterRole === Role.ACCOUNTING) {
    const exists = await Store.collection.findOne(
      { _id: sid },
      { projection: { _id: 1 } },
    );
    if (!exists) throw new AppError("Store not found", 404);
    return sid;
  }
  const ensured = await ensureStoreForOwnerLean(
    storeId,
    requesterId as any,
    requesterRole,
  );
  return ensured.sid;
};

export const listStorePayoutMethods = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
) => {
  const sid = await authorizeRead(storeId, requesterId, requesterRole);
  const methods = await PayoutMethod.find({
    storeId: sid,
    isActive: true,
  } as any)
    .sort({ isDefault: -1, createdAt: -1 })
    .lean();

  return methods.map(formatPayoutMethodMasked);
};

export const createStorePayoutMethod = async (
  storeId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole: Role | undefined,
  input: CreatePayoutMethodInput,
) => {
  const { sid } = await ensureStoreForOwner(
    storeId,
    requesterId as any,
    requesterRole,
  );
  const normalizedRef = normalizeAndValidateAccountReference(
    input.type,
    input.accountReference,
  );

  let createdMethod: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      createdMethod = null;

      const activeCount = await PayoutMethod.countDocuments({
        storeId: sid,
        isActive: true,
      } as any).session(session);

      if (activeCount >= MAX_PAYOUT_METHODS_PER_STORE) {
        throw new AppError(
          `Maximum of ${MAX_PAYOUT_METHODS_PER_STORE} active payout methods per store reached`,
          400,
        );
      }

      const duplicate = await PayoutMethod.findOne({
        storeId: sid,
        type: input.type,
        accountReference: normalizedRef,
        isActive: true,
      } as any)
        .select("_id")
        .session(session)
        .lean();

      if (duplicate) {
        throw new AppError("This payout method already exists", 409);
      }

      const shouldBeDefault = input.isDefault === true || activeCount === 0;
      if (shouldBeDefault) {
        await PayoutMethod.updateMany(
          { storeId: sid, isDefault: true } as any,
          { $set: { isDefault: false } },
          { session },
        );
      }

      const [created] = await PayoutMethod.create(
        [
          {
            storeId: sid,
            type: input.type,
            accountName: input.accountName.trim(),
            accountReference: normalizedRef,
            isActive: true,
            isDefault: shouldBeDefault,
          },
        ],
        { session },
      );

      createdMethod = created;
    });
  } finally {
    await session.endSession();
  }

  return formatPayoutMethodMasked(createdMethod);
};

export const updateStorePayoutMethod = async (
  storeId: string,
  methodId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole: Role | undefined,
  input: UpdatePayoutMethodInput,
) => {
  const { sid } = await ensureStoreForOwner(
    storeId,
    requesterId as any,
    requesterRole,
  );
  const mid = toObjectId(methodId, "methodId");

  let updatedMethod: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      updatedMethod = null;

      const method = await PayoutMethod.findOne({
        _id: mid,
        storeId: sid,
      } as any).session(session);
      if (!method) {
        throw new AppError("Payout method not found", 404);
      }

      if (input.accountName !== undefined) {
        method.accountName = input.accountName.trim();
      }

      if (input.accountReference !== undefined) {
        const normalizedRef = normalizeAndValidateAccountReference(
          method.type,
          input.accountReference,
        );
        method.accountReference = normalizedRef;
      }

      const willBeActive =
        input.isActive !== undefined ? input.isActive : method.isActive;
      const isReactivating = !method.isActive && willBeActive;

      if (!willBeActive) {
        const wasDefault = method.isDefault;
        method.isActive = false;
        method.isDefault = false;
        await method.save({ session });

        if (wasDefault) {
          const nextDefault = await PayoutMethod.findOne({
            _id: { $ne: method._id },
            storeId: sid,
            isActive: true,
          } as any)
            .sort({ createdAt: -1 })
            .session(session);
          if (nextDefault) {
            nextDefault.isDefault = true;
            await nextDefault.save({ session });
          }
        }

        updatedMethod = method;
        return;
      }

      if (isReactivating || input.accountReference !== undefined) {
        const duplicate = await PayoutMethod.findOne({
          _id: { $ne: method._id },
          storeId: sid,
          type: method.type,
          accountReference: method.accountReference,
          isActive: true,
        } as any)
          .select("_id")
          .session(session)
          .lean();
        if (duplicate) {
          throw new AppError("This payout method already exists", 409);
        }
      }

      let activeCount = 0;
      if (isReactivating) {
        activeCount = await PayoutMethod.countDocuments({
          storeId: sid,
          isActive: true,
        } as any).session(session);
        if (activeCount >= MAX_PAYOUT_METHODS_PER_STORE) {
          throw new AppError(
            `Maximum of ${MAX_PAYOUT_METHODS_PER_STORE} active payout methods per store reached`,
            400,
          );
        }
      }

      method.isActive = true;

      if (
        input.isDefault === true ||
        (isReactivating && activeCount === 0 && input.isDefault === undefined)
      ) {
        await PayoutMethod.updateMany(
          { _id: { $ne: method._id }, storeId: sid, isDefault: true } as any,
          { $set: { isDefault: false } },
          { session },
        );
        method.isDefault = true;
      } else if (input.isDefault === false && method.isDefault) {
        const nextDefault = await PayoutMethod.findOne({
          _id: { $ne: method._id },
          storeId: sid,
          isActive: true,
        } as any)
          .sort({ createdAt: -1 })
          .session(session);
        if (nextDefault) {
          method.isDefault = false;
          await method.save({ session });
          nextDefault.isDefault = true;
          await nextDefault.save({ session });
          updatedMethod = method;
          return;
        }
      }

      await method.save({ session });
      updatedMethod = method;
    });
  } finally {
    await session.endSession();
  }

  return formatPayoutMethodMasked(updatedMethod);
};

export const deleteStorePayoutMethod = async (
  storeId: string,
  methodId: string,
  requesterId: mongoose.ObjectId | string,
  requesterRole?: Role,
) => {
  const { sid } = await ensureStoreForOwner(
    storeId,
    requesterId as any,
    requesterRole,
  );
  const mid = toObjectId(methodId, "methodId");

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const method = await PayoutMethod.findOne({
        _id: mid,
        storeId: sid,
        isActive: true,
      } as any).session(session);

      if (!method) {
        throw new AppError("Payout method not found", 404);
      }

      const wasDefault = method.isDefault;
      method.isActive = false;
      method.isDefault = false;
      await method.save({ session });

      if (wasDefault) {
        const nextDefault = await PayoutMethod.findOne({
          _id: { $ne: method._id },
          storeId: sid,
          isActive: true,
        } as any)
          .sort({ createdAt: -1 })
          .session(session);
        if (nextDefault) {
          nextDefault.isDefault = true;
          await nextDefault.save({ session });
        }
      }
    });
  } finally {
    await session.endSession();
  }

  return { message: "Payout method removed successfully" };
};
