import mongoose, { ObjectId } from "mongoose";
import LoginSession from "../models/loginSession.model";
import Cart from "../../cart/models/cart.model";
import WishList from "../../wish-list/models/wish-list.model";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import Store from "../../store/models/store.model";
import hashWithCrypto from "../../../utils/hash-with-crypto";
import { toObjectId } from "../../../utils/to-object-id.util";
import { buildOwnerQuery } from "../../../utils/cart-owner.util";
import { invalidateStoreDashboardCache } from "../../../services/cache-invalidation.util";
import { MAX_CART_ITEM_QUANTITY } from "../../cart/validations/cart.validation";

export interface MergeGuestResult {
  merged: boolean;
  mergedCartItems: number;
  skippedCartItems: number;
  mergedWishListItems: number;
}

export async function mergeGuestSessionIntoUser(
  rawGuestToken: string,
  userId: mongoose.Types.ObjectId | ObjectId | string,
): Promise<MergeGuestResult> {
  if (!rawGuestToken || !rawGuestToken.trim()) {
    return {
      merged: false,
      mergedCartItems: 0,
      skippedCartItems: 0,
      mergedWishListItems: 0,
    };
  }

  const uid = toObjectId(String(userId), "userId");
  const hashedToken = hashWithCrypto(rawGuestToken.trim());
  const now = new Date();

  const candidate = await LoginSession.findOne({
    isGuest: true,
    sessionToken: hashedToken,
    revokedAt: null,
    expiresAt: { $gt: now },
  } as any)
    .select("_id")
    .lean();

  if (!candidate) {
    return {
      merged: false,
      mergedCartItems: 0,
      skippedCartItems: 0,
      mergedWishListItems: 0,
    };
  }

  let result: MergeGuestResult = {
    merged: false,
    mergedCartItems: 0,
    skippedCartItems: 0,
    mergedWishListItems: 0,
  };
  let affectedStoreIds = new Set<string>();

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Reset on transaction retry and compute fresh timestamp inside tx.
      const txNow = new Date();
      result = {
        merged: false,
        mergedCartItems: 0,
        skippedCartItems: 0,
        mergedWishListItems: 0,
      };
      affectedStoreIds = new Set<string>();

      const revoked = await LoginSession.findOneAndUpdate(
        {
          _id: candidate._id,
          isGuest: true,
          revokedAt: null,
          expiresAt: { $gt: txNow },
        } as any,
        { $set: { revokedAt: txNow, lastUsedAt: txNow } },
        { returnDocument: "after", session },
      );

      if (!revoked) {
        return;
      }

      result.merged = true;

      // 1. Merge guest Cart sequentially.
      const guestCart: any = await Cart.findOne(
        buildOwnerQuery({ sessionId: revoked._id as any }) as any,
      ).session(session);

      if (guestCart) {
        if (Array.isArray(guestCart.items) && guestCart.items.length > 0) {
          let userCart: any = await Cart.findOne(
            buildOwnerQuery({ userId: uid }) as any,
          ).session(session);
          if (!userCart) {
            const [created] = await Cart.create(
              [{ userId: uid, items: [] } as any],
              { session },
            );
            userCart = created;
          }

          const variantIds = guestCart.items.map((item: any) => item.variantId);
          const products: any[] = await Product.find({
            "variants._id": { $in: variantIds },
            isActive: true,
          } as any)
            .select("_id storeId variants")
            .session(session)
            .lean();

          const storeIds = Array.from(
            new Set(products.map((p: any) => String(p.storeId))),
          );
          const activeStores: any[] = storeIds.length
            ? await Store.find({
                _id: { $in: storeIds },
                isActive: true,
                deletedAt: null,
              } as any)
                .select("_id")
                .session(session)
                .lean()
            : [];
          const activeStoreSet = new Set(
            activeStores.map((s: any) => String(s._id)),
          );

          const variantLookup = new Map<
            string,
            { productId: any; storeId: any; stock: number; trackInventory: boolean }
          >();
          for (const product of products) {
            if (!activeStoreSet.has(String(product.storeId))) continue;
            for (const variant of product.variants || []) {
              variantLookup.set(`${String(product._id)}:${String(variant._id)}`, {
                productId: product._id,
                storeId: product.storeId,
                stock: Number(variant.stock ?? 0),
                trackInventory: variant.trackInventory !== false,
              });
            }
          }

          for (const gItem of guestCart.items) {
            if (gItem?.storeId) affectedStoreIds.add(String(gItem.storeId));
            const vidStr = String(gItem.variantId);
            const pidStr = String(gItem.productId);
            const meta = variantLookup.get(`${pidStr}:${vidStr}`);
            if (!meta) {
              result.skippedCartItems += 1;
              continue;
            }

            const effectiveCap = meta.trackInventory
              ? Math.min(MAX_CART_ITEM_QUANTITY, meta.stock)
              : MAX_CART_ITEM_QUANTITY;

            if (effectiveCap < 1) {
              result.skippedCartItems += 1;
              continue;
            }

            const existingItem = userCart.items.find(
              (uItem: any) =>
                String(uItem.variantId) === vidStr &&
                String(uItem.productId) === pidStr,
            );
            const incomingQty = Math.max(1, Number(gItem.quantity || 1));

            if (existingItem) {
              const nextQty = Math.min(
                effectiveCap,
                Number(existingItem.quantity || 1) + incomingQty,
              );
              if (nextQty > Number(existingItem.quantity || 0)) {
                existingItem.quantity = nextQty;
                result.mergedCartItems += 1;
              } else {
                result.skippedCartItems += 1;
              }
            } else {
              userCart.items.push({
                productId: meta.productId,
                variantId: gItem.variantId,
                storeId: meta.storeId,
                quantity: Math.min(effectiveCap, incomingQty),
              });
              result.mergedCartItems += 1;
            }
          }

          await userCart.save({ session });
        }

        await Cart.deleteOne({ _id: guestCart._id }, { session });
      }

      // 2. Merge guest WishList sequentially.
      const guestWish: any = await WishList.findOne(
        buildOwnerQuery({ sessionId: revoked._id as any }) as any,
      ).session(session);

      if (guestWish) {
        if (Array.isArray(guestWish.items) && guestWish.items.length > 0) {
          let userWish: any = await WishList.findOne(
            buildOwnerQuery({ userId: uid }) as any,
          ).session(session);
          if (!userWish) {
            const [created] = await WishList.create(
              [{ userId: uid, items: [] } as any],
              { session },
            );
            userWish = created;
          }

          const wishVariantIds = guestWish.items.map((item: any) => item.variantId);
          const wishProducts: any[] = await Product.find({
            "variants._id": { $in: wishVariantIds },
            isActive: true,
          } as any)
            .select("_id storeId variants._id")
            .session(session)
            .lean();
          const wishStoreIds = Array.from(
            new Set(wishProducts.map((p: any) => String(p.storeId))),
          );
          const wishActiveStores: any[] = wishStoreIds.length
            ? await Store.find({
                _id: { $in: wishStoreIds },
                isActive: true,
                deletedAt: null,
              } as any)
                .select("_id")
                .session(session)
                .lean()
            : [];
          const wishActiveStoreSet = new Set(
            wishActiveStores.map((s: any) => String(s._id)),
          );
          const activeWishVariantMap = new Map<string, { productId: any; storeId: any }>();
          for (const product of wishProducts) {
            if (!wishActiveStoreSet.has(String(product.storeId))) continue;
            for (const variant of product.variants || []) {
              activeWishVariantMap.set(
                `${String(product._id)}:${String(variant._id)}`,
                {
                  productId: product._id,
                  storeId: product.storeId,
                },
              );
            }
          }

          const existingVariants = new Set(
            userWish.items.map((item: any) => String(item.variantId)),
          );

          for (const gItem of guestWish.items) {
            if (gItem?.storeId) affectedStoreIds.add(String(gItem.storeId));
            const vidStr = String(gItem.variantId);
            const pidStr = String(gItem.productId);
            const activeMeta = activeWishVariantMap.get(`${pidStr}:${vidStr}`);
            if (!activeMeta) continue;
            if (!existingVariants.has(vidStr)) {
              userWish.items.push({
                productId: activeMeta.productId,
                variantId: gItem.variantId,
                storeId: activeMeta.storeId,
              });
              existingVariants.add(vidStr);
              result.mergedWishListItems += 1;
            }
          }

          await userWish.save({ session });
        }

        await WishList.deleteOne({ _id: guestWish._id }, { session });
      }
    });
  } finally {
    await session.endSession();
  }

  if (result.merged && affectedStoreIds.size > 0) {
    await Promise.all(
      Array.from(affectedStoreIds).map((sid) =>
        invalidateStoreDashboardCache(sid),
      ),
    );
  }

  return result;
}
