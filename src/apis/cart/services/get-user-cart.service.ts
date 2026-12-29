import Cart from "../models/cart.model";
import { mapCartResponse } from "../../../utils/response-mappers";
import {
  buildOwnerFilter,
  buildOwnerQuery,
  OwnerInput,
} from "../../../utils/cart-owner.util";
import { attachCartPricing } from "./attach-cart-pricing.util";

export const getUserCart = async (owner: OwnerInput) => {
  const queryFilter = buildOwnerQuery(owner);
  const insertFields = buildOwnerFilter(owner);

  let cart = await Cart.findOne(queryFilter as any)
    .select("-__v")
    .populate("userId", "name email")
    .populate("items.productId", "name slug images")
    .populate("items.storeId", "name logo floor")
    .lean();

  if (!cart) {
    try {
      cart = await Cart.findOneAndUpdate(
        queryFilter as any,
        { $setOnInsert: { ...insertFields, items: [] } },
        { upsert: true, returnDocument: "after" },
      )
        .select("-__v")
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      cart = await Cart.findOne(queryFilter as any)
        .select("-__v")
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    }
  }

  await attachCartPricing(cart);
  return mapCartResponse(cart, { includeUser: "userId" in insertFields });
};
