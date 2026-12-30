import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import { findActiveVariant } from "../../../utils/find-active-variant.util";
import {
  buildOwnerFilter,
  buildOwnerQuery,
  OwnerScope,
} from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";

type AddWishItemParams = {
  variantId: ObjectId | string;
} & (
  | { userId: ObjectId | string; sessionId?: undefined }
  | { sessionId: ObjectId | string; userId?: undefined }
  | { owner: OwnerScope; userId?: undefined; sessionId?: undefined }
);

const ensureWishListExists = async (
  queryFilter: Record<string, unknown>,
  insertFields: { userId: any } | { sessionId: any },
) => {
  try {
    await WishList.findOneAndUpdate(
      queryFilter as any,
      { $setOnInsert: { ...insertFields, items: [] } },
      { upsert: true, returnDocument: "after" },
    );
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }
};

export const addItemToWishList = async (params: AddWishItemParams) => {
  const { variantId } = params;
  const ownerInput =
    "owner" in params && params.owner
      ? params.owner
      : "sessionId" in params && params.sessionId
        ? { sessionId: params.sessionId }
        : { userId: (params as any).userId };
  const queryFilter = buildOwnerQuery(ownerInput);
  const insertFields = buildOwnerFilter(ownerInput);
  const { productId, storeId, vid } = await findActiveVariant(variantId);

  await ensureWishListExists(queryFilter, insertFields);

  const pushed = await WishList.findOneAndUpdate(
    {
      ...queryFilter,
      "items.variantId": { $ne: vid },
    } as any,
    {
      $push: {
        items: { productId, variantId: vid, storeId },
      },
    },
    { returnDocument: "after" },
  );

  if (pushed) {
    await invalidateStoreDashboardCache(storeId);
    return pushed;
  }

  return WishList.findOne(queryFilter as any);
};
