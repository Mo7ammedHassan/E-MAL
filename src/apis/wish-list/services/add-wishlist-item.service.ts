import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import { findActiveVariant } from "../../../utils/find-active-variant.util";
import { toObjectId } from "../../../utils/to-object-id.util";

interface AddWishItemParams {
  userId: ObjectId | string;
  variantId: ObjectId | string;
}

const ensureWishListExists = async (uid: any) => {
  try {
    await WishList.findOneAndUpdate(
      { userId: uid } as any,
      { $setOnInsert: { userId: uid, items: [] } },
      { upsert: true, returnDocument: "after" },
    );
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }
};

export const addItemToWishList = async (params: AddWishItemParams) => {
  const { userId, variantId } = params;
  const uid = toObjectId(String(userId), "userId");
  const { productId, storeId, vid } = await findActiveVariant(variantId);

  await ensureWishListExists(uid);

  const pushed = await WishList.findOneAndUpdate(
    {
      userId: uid,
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

  return WishList.findOne({ userId: uid } as any);
};
