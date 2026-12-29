import { ObjectId } from "mongoose";
import Cart from "../models/cart.model";
import { mapCartResponse } from "../../../utils/response-mappers";
import { toObjectId } from "../../../utils/to-object-id.util";
import { attachCartPricing } from "./attach-cart-pricing.util";

export const getUserCart = async (userId: ObjectId | string) => {
  const id = toObjectId(String(userId), "userId");

  let cart = await Cart.findOne({ userId: id } as any)
    .populate("userId", "name email")
    .populate("items.productId", "name slug images")
    .populate("items.storeId", "name logo floor")
    .lean();

  if (!cart) {
    try {
      cart = await Cart.findOneAndUpdate(
        { userId: id } as any,
        { $setOnInsert: { userId: id, items: [] } },
        { upsert: true, returnDocument: "after" },
      )
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      cart = await Cart.findOne({ userId: id } as any)
        .populate("userId", "name email")
        .populate("items.productId", "name slug images")
        .populate("items.storeId", "name logo floor")
        .lean();
    }
  }

  await attachCartPricing(cart);
  return mapCartResponse(cart, { includeUser: true });
};
