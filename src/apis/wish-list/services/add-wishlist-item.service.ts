import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import { findActiveVariant } from "../../../utils/find-active-variant.util";
import { buildOwnerFilter, OwnerScope } from "../../../utils/cart-owner.util";

type AddWishItemParams = {
  variantId: ObjectId | string;
} & (
  | { userId: ObjectId | string; sessionId?: undefined }
  | { sessionId: ObjectId | string; userId?: undefined }
  | { owner: OwnerScope; userId?: undefined; sessionId?: undefined }
);

const ensureWishListExists = async (filter: { userId: any } | { sessionId: any }) => {
  try {
    await WishList.findOneAndUpdate(
      filter as any,
      { $setOnInsert: { ...filter, items: [] } },
      { upsert: true, returnDocument: "after" },
    );
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }
};

export const addItemToWishList = async (params: AddWishItemParams) => {
  const { variantId } = params;
  const filter =
    "owner" in params && params.owner
      ? buildOwnerFilter(params.owner)
      : "sessionId" in params && params.sessionId
        ? buildOwnerFilter({ sessionId: params.sessionId })
        : buildOwnerFilter({ userId: (params as any).userId });
  const { productId, storeId, vid } = await findActiveVariant(variantId);

  await ensureWishListExists(filter);

  const pushed = await WishList.findOneAndUpdate(
    {
      ...filter,
      "items.variantId": { $ne: vid },
    } as any,
    {
      $push: {
        items: { productId, variantId: vid, storeId },
      },
    },
    { returnDocument: "after" },
  );

  if (pushed) return pushed;

  return WishList.findOne(filter as any);
};
