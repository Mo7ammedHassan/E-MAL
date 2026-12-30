import mongoose from "mongoose";
import { CategoryRef, ProductRef, StoreRef, UserRef } from "../types/ref.types";
import { deriveStoreOrderWorkspaceSignals } from "../apis/store/services/store-order-workspace.util";

const isObjectIdLike = (value: unknown): boolean => {
  if (!value || typeof value !== "object") return false;
  if (value instanceof mongoose.Types.ObjectId) return true;
  return (value as { _bsontype?: string })._bsontype === "ObjectId";
};

const isPopulatedDoc = (value: unknown): boolean => {
  if (!value || typeof value !== "object" || isObjectIdLike(value)) {
    return false;
  }
  return (value as { _id?: unknown })._id !== undefined;
};

const toPlainObject = (doc: any): any => {
  if (!doc || typeof doc !== "object" || isObjectIdLike(doc)) {
    return doc;
  }
  if (typeof doc.toObject === "function") {
    return doc.toObject();
  }
  return { ...doc };
};

const extractIdString = (value: any): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (isObjectIdLike(value)) return value.toString();
  if (typeof value === "object" && value._id !== undefined) {
    return extractIdString(value._id);
  }
  return String(value);
};

const mapRefField = (
  target: any,
  idKey: string,
  refKey: string,
  toRef: (value: any) => any,
  includeRef: boolean,
) => {
  if (!Object.prototype.hasOwnProperty.call(target, idKey)) return;

  const rawValue = target[idKey];
  if (!includeRef) {
    delete target[idKey];
    return;
  }

  if (rawValue === null) {
    target[refKey] = null;
    delete target[idKey];
    return;
  }

  if (isPopulatedDoc(rawValue)) {
    target[refKey] = toRef(rawValue);
    delete target[idKey];
  }
  // Unpopulated ObjectId or string: keep `*Id` intact rather than emitting `{}`.
};

export const toCategoryRef = (category: any): CategoryRef | null => {
  if (!isPopulatedDoc(category)) return null;
  const plain = toPlainObject(category);
  return {
    _id: plain._id,
    name: plain.name,
    slug: plain.slug,
  };
};

export const toStoreRef = (store: any): StoreRef | null => {
  if (!isPopulatedDoc(store)) return null;
  const plain = toPlainObject(store);
  return {
    _id: plain._id,
    name: plain.name,
    logo: plain.logo,
    ...(plain.floor != null ? { floor: plain.floor } : {}),
  };
};

export const toUserRef = (user: any): UserRef | null => {
  if (!isPopulatedDoc(user)) return null;
  const plain = toPlainObject(user);
  return {
    _id: plain._id,
    name: plain.name,
    email: plain.email,
  };
};

export const toProductRef = (product: any): ProductRef | null => {
  if (!isPopulatedDoc(product)) return null;
  const plain = toPlainObject(product);
  return {
    _id: plain._id,
    name: plain.name,
    slug: plain.slug,
    images: plain.images,
  };
};

export const mapStoreResponse = (
  store: any,
  options: { includeOwner?: boolean; includeCommission?: boolean } = {},
) => {
  if (!store || typeof store !== "object") return store;

  const next: any = toPlainObject(store);

  mapRefField(next, "categoryId", "category", toCategoryRef, true);
  mapRefField(next, "ownerId", "owner", toUserRef, Boolean(options.includeOwner));

  if (!options.includeCommission) {
    delete next.commissionRate;
  }

  return next;
};

export const mapProductResponse = (
  product: any,
  options: { includeCategory?: boolean; includeStore?: boolean } = {},
) => {
  if (!product || typeof product !== "object") return product;

  const next: any = toPlainObject(product);

  mapRefField(
    next,
    "categoryId",
    "category",
    toCategoryRef,
    options.includeCategory !== false,
  );
  if (Array.isArray(next.categoryIds)) {
    if (options.includeCategory === false) {
      delete next.categoryIds;
    } else if (
      next.categoryIds.length === 0 ||
      next.categoryIds.every((item: any) => isPopulatedDoc(item))
    ) {
      next.categories = next.categoryIds.map(toCategoryRef).filter(Boolean);
      delete next.categoryIds;
    }
  }
  mapRefField(
    next,
    "storeId",
    "store",
    toStoreRef,
    options.includeStore !== false,
  );

  return next;
};

export const mapCategoryResponse = (
  category: any,
  options: { includeCommission?: boolean } = {},
) => {
  if (!category || typeof category !== "object") return category;

  const next: any = toPlainObject(category);

  mapRefField(next, "parentId", "parent", toCategoryRef, true);

  if (!options.includeCommission) {
    delete next.commissionRate;
  }

  return next;
};

export const mapAddressResponse = (address: any) => {
  if (!address || typeof address !== "object") return address;

  const next: any = toPlainObject(address);

  if (Object.prototype.hasOwnProperty.call(next, "userId")) {
    delete next.userId;
  }

  return next;
};

const mapItemProductStore = (item: any) => {
  if (!item || typeof item !== "object") return item;

  const next: any = toPlainObject(item);

  mapRefField(next, "productId", "product", toProductRef, true);
  mapRefField(next, "storeId", "store", toStoreRef, true);

  return next;
};

export const mapCartResponse = (
  cart: any,
  options: { includeUser?: boolean } = {},
) => {
  if (!cart || typeof cart !== "object") return cart;

  const next: any = toPlainObject(cart);

  next.isGuest = Boolean(next.sessionId);
  delete next.sessionId;
  mapRefField(next, "userId", "user", toUserRef, Boolean(options.includeUser));

  if (Array.isArray(next.items)) {
    next.items = next.items.map(mapItemProductStore);
  }

  return next;
};

export const mapWishListResponse = (
  list: any,
  options: { includeUser?: boolean } = {},
) => {
  if (!list || typeof list !== "object") return list;

  const next: any = toPlainObject(list);

  next.isGuest = Boolean(next.sessionId);
  delete next.sessionId;
  mapRefField(next, "userId", "user", toUserRef, Boolean(options.includeUser));

  if (Array.isArray(next.items)) {
    next.items = next.items.map(mapItemProductStore);
  }

  return next;
};

const mapOrderStoreEntry = (
  storeEntry: any,
  options: { includeCommission?: boolean } = {},
) => {
  if (!storeEntry || typeof storeEntry !== "object") return storeEntry;

  const storeCopy: any = toPlainObject(storeEntry);

  mapRefField(storeCopy, "storeId", "store", toStoreRef, true);

  if (!options.includeCommission) {
    delete storeCopy.commissionRate;
    delete storeCopy.commissionAmount;
    delete storeCopy.netStoreAmount;
  }

  if (Array.isArray(storeCopy.items)) {
    storeCopy.items = storeCopy.items.map(mapItemProductStore);
  }

  return storeCopy;
};

export const mapOrderResponse = (
  order: any,
  options: { includeUser?: boolean; includeCommission?: boolean } = {},
) => {
  if (!order || typeof order !== "object") return order;

  const next: any = toPlainObject(order);

  mapRefField(next, "userId", "user", toUserRef, Boolean(options.includeUser));

  if (Array.isArray(next.stores)) {
    next.stores = next.stores.map((entry: any) =>
      mapOrderStoreEntry(entry, {
        includeCommission: Boolean(options.includeCommission),
      }),
    );
  }

  if (next.payment && typeof next.payment === "object") {
    const paymentCopy = toPlainObject(next.payment);
    delete paymentCopy.processedWebhookEventIds;
    next.payment = paymentCopy;
  }

  if (next.delivery && typeof next.delivery === "object") {
    const deliveryCopy = toPlainObject(next.delivery);
    deliveryCopy.hasConfirmationCode = Boolean(
      deliveryCopy.confirmationOtpHash,
    );
    delete deliveryCopy.confirmationOtpHash;
    delete deliveryCopy.confirmationOtpAttempts;
    next.delivery = deliveryCopy;
  }

  delete next.__v;

  return next;
};

/**
 * Map an order into a store-scoped view. This enforces strict data isolation
 * for store-facing APIs: only the matching store entry and its items are kept,
 * and global sensitive fields are removed.
 */
export const mapStoreOrderResponse = (order: any, storeId: any) => {
  if (!order || typeof order !== "object") return order;

  const next: any = toPlainObject(order);
  const targetStoreId = extractIdString(storeId);
  const matchedRawStore =
    targetStoreId && Array.isArray(next.stores)
      ? next.stores.find((s: any) => extractIdString(s?.storeId) === targetStoreId)
      : undefined;

  // Compute safe store-relevant lifecycle signals BEFORE stripping global order/delivery fields.
  const signals = matchedRawStore
    ? deriveStoreOrderWorkspaceSignals(next, matchedRawStore)
    : null;

  // Remove global sensitive fields
  if (Object.prototype.hasOwnProperty.call(next, "orderStatus")) {
    delete next.orderStatus;
  }
  // Remove entire payment object for store view
  if (Object.prototype.hasOwnProperty.call(next, "payment")) {
    delete next.payment;
  }

  // Remove totals
  if (Object.prototype.hasOwnProperty.call(next, "totals")) {
    delete next.totals;
  }

  // Remove user/buyer sensitive info
  if (Object.prototype.hasOwnProperty.call(next, "userId")) delete next.userId;
  if (Object.prototype.hasOwnProperty.call(next, "user")) delete next.user;
  if (Object.prototype.hasOwnProperty.call(next, "buyerSnapshot")) {
    delete next.buyerSnapshot;
  }

  // Remove delivery information entirely
  if (Object.prototype.hasOwnProperty.call(next, "delivery")) {
    delete next.delivery;
  }

  // Remove internal history, cancellation timestamp, and concurrency version
  delete next.statusHistory;
  delete next.cancelledAt;
  delete next.__v;

  // Ensure stores array contains only the matching store
  if (!targetStoreId) {
    next.stores = [];
    if (Array.isArray(next.missingItems)) {
      next.missingItems = [];
    }
    return next;
  }

  if (Array.isArray(next.stores)) {
    next.stores = next.stores
      .filter((s: any) => extractIdString(s?.storeId) === targetStoreId)
      .map((s: any) => {
        const storeCopy: any = mapOrderStoreEntry(s, {
          includeCommission: true,
        });

        // Never expose rider ObjectId to store owners.
        delete storeCopy.handedOverByRiderId;
        if (!storeCopy.storeFulfillmentStatus) {
          storeCopy.storeFulfillmentStatus = "waiting_rider";
        }

        // Ensure subtotal exists and is a number
        if (typeof storeCopy.subtotal !== "number") {
          storeCopy.subtotal = Array.isArray(storeCopy.items)
            ? storeCopy.items.reduce(
                (sum: number, it: any) => sum + Number(it.totalPrice || 0),
                0,
              )
            : 0;
        }

        return storeCopy;
      });
  } else {
    next.stores = [];
  }

  // Filter missingItems to this store only
  if (Array.isArray(next.missingItems)) {
    next.missingItems = next.missingItems.filter(
      (mi: any) => extractIdString(mi?.storeId) === targetStoreId,
    );
  }

  // Attach safe store-level operational flags (no buyer PII, other-store data, or global totals).
  if (signals) {
    next.storeViewStatus = signals.storeViewStatus;
    next.isCancelled = signals.isCancelled;
    next.isWaitingCustomer = signals.isWaitingCustomer;
    if (signals.cancellationReason) {
      next.cancellationReason = signals.cancellationReason;
    }
    next.pickupState = signals.pickupState;
    next.handedOverAt = signals.handedOverAt;
  }

  return next;
};

export const mapProductCountArray = (items: any[]) => {
  if (!Array.isArray(items)) return items;
  return items.map((item) => {
    const next: any = toPlainObject(item);
    mapRefField(next, "productId", "product", toProductRef, true);
    return next;
  });
};

export const mapUserResponse = (user: any) => {
  if (!user || typeof user !== "object") return user;

  const next: any = toPlainObject(user);
  delete next.hashPassword;
  delete next.password;
  delete next.tokenVersion;
  delete next.passwordChangedAt;
  delete next.__v;
  delete next.deletedAt;

  return next;
};

export const mapNotificationResponse = (notification: any) => {
  if (!notification || typeof notification !== "object") return notification;

  const next: any = toPlainObject(notification);
  delete next.__v;

  return next;
};
