import mongoose, { ObjectId } from "mongoose";
import { mapAddressResponse } from "../../../utils/response-mappers";
import Address from "../model/address.model";
import {
  getOwnedAddressDocument,
  toObjectId,
} from "./address-shared.service";

export const setDefaultAddress = async (
  userId: ObjectId | string,
  addressId: ObjectId | string,
  requestedIsDefault?: boolean,
) => {
  const uid = toObjectId(userId, "user id");

  let updated: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const address = await getOwnedAddressDocument(uid, addressId, session);

      // Explicit boolean is idempotent ({ isDefault: true } stays true);
      // omitted boolean toggles current state.
      const nextIsDefault =
        requestedIsDefault === undefined
          ? !address.isDefault
          : requestedIsDefault;

      if (nextIsDefault) {
        await Address.updateMany(
          {
            userId: uid,
            _id: { $ne: address._id },
            isDefault: true,
          } as any,
          { $set: { isDefault: false } },
          { session },
        );
      }

      address.isDefault = nextIsDefault;
      updated = await address.save({ session });
    });
  } finally {
    await session.endSession();
  }

  return mapAddressResponse(updated.toObject());
};
