import mongoose, { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import Address from "../model/address.model";
import { toObjectId } from "./address-shared.service";

export const deleteAddress = async (
  userId: ObjectId | string,
  addressId: ObjectId | string,
) => {
  const uid = toObjectId(userId, "user id");
  const aid = toObjectId(addressId, "address id");

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const deleted = await Address.findOneAndDelete(
        { _id: aid, userId: uid } as any,
        { session },
      );

      if (!deleted) {
        throw new AppError("Address not found", 404);
      }

      if (deleted.isDefault) {
        const nextDefault = await Address.findOne({ userId: uid } as any)
          .sort({ updatedAt: -1 })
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
};
