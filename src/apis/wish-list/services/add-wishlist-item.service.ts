import { ObjectId } from "mongoose";
import WishList from "../models/wish-list.model";
import { findActiveVariant } from "../../../utils/find-active-variant.util";
import { toObjectId } from "../../../utils/to-object-id.util";

interface AddWishItemParams {
  userId: ObjectId | string;
  variantId: ObjectId | string;
}

export const addItemToWishList = async (params: AddWishItemParams) => {
  const { userId, variantId } = params;
  const uid = toObjectId(String(userId), "userId");
  const { productId, storeId, vid } = await findActiveVariant(variantId);

  const list: any = await WishList.findOne({ userId: uid } as any);
  if (!list) {
    return WishList.create({
      userId: uid,
      items: [{ productId, variantId: vid, storeId }],
    } as any);
  }

  const exists = list.items.find(
    (i: any) => i.variantId?.toString() === vid.toString(),
  );
  if (exists) {
    return list;
  }

  list.items.push({ productId, variantId: vid, storeId });
  await list.save();
  return list;
};
