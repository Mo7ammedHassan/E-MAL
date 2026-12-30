import mongoose, { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { toObjectId as strictToObjectId } from "../../../utils/to-object-id.util";
import Address from "../model/address.model";

export const MAX_ADDRESSES_PER_USER = 10;

export const toObjectId = (
  value: ObjectId | mongoose.Types.ObjectId | string,
  fieldName: string,
): mongoose.Types.ObjectId => {
  if (value instanceof mongoose.Types.ObjectId) {
    return value;
  }

  if (typeof value === "string") {
    return strictToObjectId(value, fieldName);
  }

  if (value && typeof value === "object") {
    return strictToObjectId(String(value), fieldName);
  }

  throw new AppError(`Invalid ${fieldName}`, 400);
};

export const getOwnedAddressDocument = async (
  userId: ObjectId | mongoose.Types.ObjectId | string,
  addressId: ObjectId | mongoose.Types.ObjectId | string,
  session?: mongoose.ClientSession,
) => {
  const uid = toObjectId(userId, "user id");
  const aid = toObjectId(addressId, "address id");

  const query = Address.findOne({ _id: aid, userId: uid } as any);
  if (session) {
    query.session(session);
  }
  const address = await query;
  if (!address) {
    throw new AppError("Address not found", 404);
  }

  return address;
};
