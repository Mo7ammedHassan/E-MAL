import { ObjectId } from "mongoose";
import AppError from "../../../utils/app-error";
import { mapAddressResponse } from "../../../utils/response-mappers";
import Address from "../model/address.model";
import { toObjectId } from "./address-shared.service";

export const getAddressById = async (
  userId: ObjectId | string,
  addressId: ObjectId | string,
) => {
  const uid = toObjectId(userId, "user id");
  const aid = toObjectId(addressId, "address id");
  const address = await Address.findOne({ _id: aid, userId: uid } as any)
    .select("-__v")
    .lean();
  if (!address) {
    throw new AppError("Address not found", 404);
  }
  return mapAddressResponse(address);
};
