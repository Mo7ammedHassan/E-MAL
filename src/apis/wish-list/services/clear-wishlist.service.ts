import WishList from "../models/wish-list.model";
import { buildOwnerQuery, OwnerInput } from "../../../utils/cart-owner.util";

export const clearUserWishList = async (owner: OwnerInput) => {
  const filter = buildOwnerQuery(owner);
  await WishList.updateOne(filter as any, { $set: { items: [] } });
};
