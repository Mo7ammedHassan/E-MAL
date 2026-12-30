import WishList from "../models/wish-list.model";
import { buildOwnerQuery, OwnerInput } from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";

export const clearUserWishList = async (owner: OwnerInput) => {
  const filter = buildOwnerQuery(owner);
  const existing: any = await WishList.findOneAndUpdate(
    filter as any,
    { $set: { items: [] } },
    { returnDocument: "before" },
  )
    .select("items.storeId")
    .lean();

  if (Array.isArray(existing?.items) && existing.items.length > 0) {
    const storeIds = new Set<string>(
      existing.items
        .map((i: any) => (i?.storeId ? String(i.storeId) : ""))
        .filter(Boolean),
    );
    await Promise.all(
      Array.from(storeIds).map((sid) => invalidateStoreDashboardCache(sid)),
    );
  }
};
