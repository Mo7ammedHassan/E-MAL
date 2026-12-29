import Cart from "../models/cart.model";
import { buildOwnerQuery, OwnerInput } from "../../../utils/cart-owner.util";

export const clearUserCart = async (owner: OwnerInput) => {
  const filter = buildOwnerQuery(owner);
  await Cart.updateOne(filter as any, { $set: { items: [] } });
};
