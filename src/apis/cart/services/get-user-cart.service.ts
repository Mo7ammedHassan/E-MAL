import Cart from "../models/cart.model";
import { mapCartResponse } from "../../../utils/response-mappers";
import { buildOwnerFilter, OwnerInput } from "../../../utils/cart-owner.util";
import { attachCartPricing } from "./attach-cart-pricing.util";

export const getUserCart = async (owner: OwnerInput) => {
  const filter = buildOwnerFilter(owner);

  let cart = await Cart.findOne(filter as any)
    .populate("userId", "name email")
    .populate("items.productId", "name slug images")
    .populate("items.storeId", "name logo floor")
    .lean();

  if (!cart) {
    try {
      cart = await Cart.findOneAndUpdate(
        filter as any,
        { $setOnInsert: { ...filter, items: [] } },
        { upsert: true, returnDocument: "after" },
      )
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      cart = await Cart.findOne(filter as any)
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    }
  }

  await attachCartPricing(cart);
  return mapCartResponse(cart, { includeUser: "userId" in filter });
};
