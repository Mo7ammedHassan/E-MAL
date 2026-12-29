import WishList from "../models/wish-list.model";
import { buildOwnerFilter, OwnerInput } from "../../../utils/cart-owner.util";

export const clearUserWishList = async (owner: OwnerInput) => {
  const filter = buildOwnerFilter(owner);
  await WishList.updateOne(filter as any, { $set: { items: [] } });
};
