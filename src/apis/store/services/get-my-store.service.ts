import { ObjectId } from "mongoose";
import { Role } from "../../auth/models/user.model";
import { IStoreResponse } from "../types/store.types";
import Store from "../models/store.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { mapStoreResponse } from "../../../utils/response-mappers";

/**
 * Get my store (owner/admin) in a single lean query.
 */
export const getMyStore = async (
  storeId: string,
  ownerId: ObjectId | string,
  userRole?: Role,
): Promise<IStoreResponse> => {
  const sid = toObjectId(storeId, "storeId");
  const store: any = await Store.findById(sid)
    .select("-__v -deletedAt")
    .populate("categoryId", "name slug")
    .populate("ownerId", "name email")
    .lean();

  if (!store) {
    throw new AppError("Store not found", 404);
  }

  const storeOwnerId =
    store.ownerId && typeof store.ownerId === "object" && store.ownerId._id
      ? store.ownerId._id
      : store.ownerId;
  if (userRole !== Role.ADMIN && String(storeOwnerId) !== String(ownerId)) {
    throw new AppError("You do not own this store", 403);
  }

  return mapStoreResponse(store, {
    includeOwner: true,
    includeCommission: true,
  }) as IStoreResponse;
};
