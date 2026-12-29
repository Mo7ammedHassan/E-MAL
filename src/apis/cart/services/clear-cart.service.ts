import Cart from "../models/cart.model";
import { buildOwnerFilter, OwnerInput } from "../../../utils/cart-owner.util";

export const clearUserCart = async (owner: OwnerInput) => {
  const filter = buildOwnerFilter(owner);
  await Cart.updateOne(filter as any, { $set: { items: [] } });
};
