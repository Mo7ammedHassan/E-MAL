import { ObjectId } from "mongoose";
import { Role } from "../../auth/models/user.model";
import { IStoreResponse } from "../types/store.types";
import { ensureStoreForOwner } from "../products/services/shared/ensure-store-for-owner.util";
import { mapStoreResponse } from "../../../utils/response-mappers";

/**
 * Get my store (owner's store)
 */
export const getMyStore = async (
  storeId: string,
  ownerId: ObjectId | string,
  userRole?: Role,
): Promise<IStoreResponse> => {
  try {
    const { store } = await ensureStoreForOwner(storeId, ownerId, userRole);
    await (store as any).populate([
      { path: "categoryId", select: "name slug" },
      { path: "ownerId", select: "name email" },
    ]);
    return mapStoreResponse((store as any).toObject(), {
      includeOwner: true,
      includeCommission: true,
    }) as IStoreResponse;
  } catch (error: any) {
    throw error;
  }
};
