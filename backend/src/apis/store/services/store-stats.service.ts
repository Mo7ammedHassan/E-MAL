import mongoose, { ObjectId } from "mongoose";
import Cart from "../../cart/models/cart.model";
import WishList from "../../wish-list/models/wish-list.model";
import Order from "../../order/models/order.model";
import { mapProductCountArray } from "../../../utils/response-mappers";
import { ProductRef } from "../../../types/ref.types";
import { Product as ProdModel } from "../../products-and-variants/model/products-and-variants.model";
import cacheService from "../../../services/cache.service";
import { CACHE_NS } from "../../../services/cache-invalidation.util";

export interface StoreDashboardStats {
  totalProducts: number;
  productsInCarts: Array<{ product: ProductRef | null; count: number }>;
  productsInWishlists: Array<{ product: ProductRef | null; count: number }>;
  bestSelling?: Array<{ product: ProductRef | null; sold: number }>;
}

export const getStoreDashboard = async (
  storeId: mongoose.Types.ObjectId | ObjectId | string,
) => {
  const sid =
    typeof storeId === "string"
      ? new mongoose.Types.ObjectId(storeId)
      : storeId;

  return cacheService.getOrSet(
    `${CACHE_NS.DASHBOARD}:${String(sid)}`,
    "summary",
    60,
    async () => {
  const [totalProducts, cartAgg, wishAgg, orderAgg] = await Promise.all([
    ProdModel.countDocuments({ storeId: sid, isActive: true } as any),

    // Match BEFORE unwind so MongoDB can filter documents early.
    Cart.aggregate([
      { $match: { "items.storeId": sid } },
      { $unwind: "$items" },
      { $match: { "items.storeId": sid } },
      {
        $group: {
          _id: "$items.productId",
          count: { $sum: "$items.quantity" },
        },
      },
    ]),

    WishList.aggregate([
      { $match: { "items.storeId": sid } },
      { $unwind: "$items" },
      { $match: { "items.storeId": sid } },
      {
        $group: {
          _id: "$items.productId",
          count: { $sum: 1 },
        },
      },
    ]),

    // Exclude cancelled, rejected, failed, refunded, and unpaid online orders from best-selling stats.
    Order.aggregate([
      {
        $match: {
          "stores.storeId": sid,
          orderStatus: { $ne: "cancelled" },
          "payment.status": { $nin: ["failed", "refunded"] },
          $nor: [{ "payment.method": "online", "payment.status": "pending" }],
        },
      },
      { $unwind: "$stores" },
      {
        $match: {
          "stores.storeId": sid,
          "stores.status": { $ne: "rejected" },
        },
      },
      { $unwind: "$stores.items" },
      {
        $group: {
          _id: "$stores.items.productId",
          sold: { $sum: "$stores.items.quantity" },
        },
      },
      { $sort: { sold: -1 } },
      { $limit: 10 },
    ]),
  ]);

  const productsInCarts = cartAgg.map((r: any) => ({
    productId: r._id,
    count: r.count,
  }));

  const productsInWishlists = wishAgg.map((r: any) => ({
    productId: r._id,
    count: r.count,
  }));

  const bestSelling = orderAgg.map((r: any) => ({
    productId: r._id,
    sold: r.sold,
  }));

  const productIds = new Set<string>();
  [...productsInCarts, ...productsInWishlists, ...bestSelling].forEach(
    (item: any) => {
      if (item?.productId) {
        productIds.add(String(item.productId));
      }
    },
  );

  const productList = productIds.size
    ? await ProdModel.find({ _id: { $in: Array.from(productIds) } })
        .select("name slug images")
        .lean()
    : [];
  const productMap = new Map(
    productList.map((product: any) => [String(product._id), product]),
  );

  const attachProduct = (item: any) => ({
    ...item,
    productId: productMap.get(String(item.productId)) || null,
  });

  return {
    totalProducts,
    productsInCarts: mapProductCountArray(productsInCarts.map(attachProduct)),
    productsInWishlists: mapProductCountArray(
      productsInWishlists.map(attachProduct),
    ),
    bestSelling: mapProductCountArray(bestSelling.map(attachProduct)),
  };
    },
  );
};
