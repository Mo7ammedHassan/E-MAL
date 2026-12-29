import mongoose, { ObjectId } from "mongoose";
import Rating, { RatingTargetType } from "../models/rating.model";
import Store from "../../store/models/store.model";
import { Product } from "../../products-and-variants/model/products-and-variants.model";
import Order from "../../order/models/order.model";
import { Role } from "../../auth/models/user.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import {
  CreateRatingInput,
  UpdateRatingInput,
} from "../validations/rating.validation";
import {
  invalidateProductCache,
  invalidateStoreCache,
} from "../../../services/cache-invalidation.util";

const mapRatingDoc = (doc: any, options: { publicView?: boolean } = {}) => {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  const userObj = plain.userId;
  if (userObj && typeof userObj === "object" && userObj._id) {
    plain.user = {
      _id: userObj._id,
      name: userObj.name,
    };
    delete plain.userId;
  }
  if (options.publicView) {
    delete plain.orderId;
  }
  delete plain.__v;
  return plain;
};

const ensureActiveTarget = async (
  targetType: RatingTargetType,
  targetId: mongoose.Types.ObjectId,
  session?: mongoose.ClientSession,
): Promise<{ ownerId: any; averageRating: number; ratingsCount: number }> => {
  if (targetType === "store") {
    const query = Store.findOne({
      _id: targetId,
      isActive: true,
      deletedAt: null,
    } as any)
      .select("_id ownerId averageRating ratingsCount")
      .lean();
    if (session) query.session(session);
    const store: any = await query;
    if (!store) {
      throw new AppError("Store not found", 404);
    }
    return {
      ownerId: store.ownerId,
      averageRating: Number(store.averageRating ?? 0),
      ratingsCount: Number(store.ratingsCount ?? 0),
    };
  }

  const productQuery = Product.findOne({
    _id: targetId,
    isActive: true,
  } as any)
    .select("_id storeId averageRating ratingsCount")
    .lean();
  if (session) productQuery.session(session);
  const product: any = await productQuery;
  if (!product) {
    throw new AppError("Product not found", 404);
  }

  const storeQuery = Store.findOne({
    _id: product.storeId,
    isActive: true,
    deletedAt: null,
  } as any)
    .select("_id ownerId")
    .lean();
  if (session) storeQuery.session(session);
  const store: any = await storeQuery;
  if (!store) {
    throw new AppError("Product not found", 404);
  }
  return {
    ownerId: store.ownerId,
    averageRating: Number(product.averageRating ?? 0),
    ratingsCount: Number(product.ratingsCount ?? 0),
  };
};

export const recalculateTargetRating = async (
  targetType: RatingTargetType,
  targetId: mongoose.Types.ObjectId,
  session?: mongoose.ClientSession,
) => {
  const aggQuery = Rating.aggregate([
    { $match: { targetType, targetId } },
    {
      $group: {
        _id: null,
        avg: { $avg: "$rating" },
        count: { $sum: 1 },
      },
    },
  ]);
  if (session) aggQuery.session(session);
  const agg = await aggQuery;

  const ratingsCount = agg[0]?.count ?? 0;
  const averageRating =
    ratingsCount > 0 ? Math.round(Number(agg[0].avg) * 100) / 100 : 0;

  if (targetType === "store") {
    await Store.updateOne(
      { _id: targetId } as any,
      { $set: { averageRating, ratingsCount } },
      session ? { session } : undefined,
    );
  } else {
    // Do NOT bump __v: averageRating/ratingsCount are disjoint from store owner edits.
    await Product.updateOne(
      { _id: targetId } as any,
      { $set: { averageRating, ratingsCount } },
      session ? { session } : undefined,
    );
  }

  return { averageRating, ratingsCount };
};

export const createRating = async (
  userId: ObjectId | string,
  body: CreateRatingInput,
) => {
  const uid = toObjectId(String(userId), "userId");
  const tid = toObjectId(body.targetId, "targetId");

  let createdDoc: any = null;
  let summary = { averageRating: 0, ratingsCount: 0 };

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      createdDoc = null;
      summary = { averageRating: 0, ratingsCount: 0 };

      const target = await ensureActiveTarget(
        body.targetType,
        tid as any,
        session,
      );
      if (String(target.ownerId) === String(uid)) {
        throw new AppError("You cannot rate your own store or product", 400);
      }

      const orderFilter: Record<string, unknown> = {
        userId: uid,
        orderStatus: "delivered",
      };
      if (body.orderId) {
        orderFilter._id = toObjectId(body.orderId, "orderId");
      }
      if (body.targetType === "store") {
        orderFilter["stores.storeId"] = tid;
      } else {
        orderFilter["stores.items.productId"] = tid;
      }

      const verifiedOrder = await Order.findOne(orderFilter as any)
        .select("_id")
        .session(session)
        .lean();
      if (!verifiedOrder) {
        throw new AppError(
          "Only verified buyers with a delivered order can rate this item",
          403,
        );
      }

      const [created] = await Rating.create(
        [
          {
            userId: uid,
            targetType: body.targetType,
            targetId: tid,
            orderId: verifiedOrder._id,
            rating: body.rating,
            ...(body.comment !== undefined ? { comment: body.comment } : {}),
          } as any,
        ],
        { session },
      );
      createdDoc = created;
      summary = await recalculateTargetRating(
        body.targetType,
        tid as any,
        session,
      );
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError("You have already rated this item", 409);
    }
    throw err;
  } finally {
    await session.endSession();
  }

  if (body.targetType === "store") {
    await invalidateStoreCache(tid);
  } else {
    await invalidateProductCache();
  }

  return {
    rating: mapRatingDoc(createdDoc),
    ...summary,
  };
};

export const listTargetRatings = async (
  targetType: RatingTargetType,
  targetId: string,
  pagination?: PaginationInput,
) => {
  const tid = toObjectId(targetId, "targetId");
  const target = await ensureActiveTarget(targetType, tid as any);
  const { page, limit, skip } = resolvePagination(pagination);

  const filter = { targetType, targetId: tid };
  const [ratings, total] = await Promise.all([
    Rating.find(filter as any)
      .populate("userId", "name")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Rating.countDocuments(filter as any),
  ]);

  return {
    ratings: ratings.map((doc) => mapRatingDoc(doc, { publicView: true })),
    averageRating: target.averageRating,
    ratingsCount: target.ratingsCount,
    ...buildPaginationMeta(total, page, limit),
  };
};

export const listMyRatings = async (
  userId: ObjectId | string,
  pagination?: PaginationInput,
) => {
  const uid = toObjectId(String(userId), "userId");
  const { page, limit, skip } = resolvePagination(pagination);

  const [ratings, total] = await Promise.all([
    Rating.find({ userId: uid } as any)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Rating.countDocuments({ userId: uid } as any),
  ]);

  return {
    ratings: ratings.map((doc) => mapRatingDoc(doc)),
    ...buildPaginationMeta(total, page, limit),
  };
};

export const updateRating = async (
  ratingId: string,
  userId: ObjectId | string,
  body: UpdateRatingInput,
) => {
  const rid = toObjectId(ratingId, "ratingId");

  let updatedDoc: any = null;
  let summary = { averageRating: 0, ratingsCount: 0 };

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      updatedDoc = null;
      summary = { averageRating: 0, ratingsCount: 0 };

      const doc = await Rating.findById(rid).session(session);
      if (!doc) {
        throw new AppError("Rating not found", 404);
      }

      if (String(doc.userId) !== String(userId)) {
        throw new AppError("You can only update your own rating", 403);
      }

      if (body.rating !== undefined) {
        doc.rating = body.rating;
      }
      if (body.comment !== undefined) {
        doc.comment = body.comment === null ? undefined : body.comment;
      }

      await doc.save({ session });
      updatedDoc = doc;
      summary = await recalculateTargetRating(
        doc.targetType,
        doc.targetId,
        session,
      );
    });
  } finally {
    await session.endSession();
  }

  if (updatedDoc.targetType === "store") {
    await invalidateStoreCache(updatedDoc.targetId);
  } else {
    await invalidateProductCache();
  }

  return {
    rating: mapRatingDoc(updatedDoc),
    ...summary,
  };
};

export const deleteRating = async (
  ratingId: string,
  userId: ObjectId | string,
  userRole: Role,
) => {
  const rid = toObjectId(ratingId, "ratingId");

  let summary = { averageRating: 0, ratingsCount: 0 };
  let deletedTargetType: RatingTargetType | null = null;
  let deletedTargetId: mongoose.Types.ObjectId | null = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      summary = { averageRating: 0, ratingsCount: 0 };
      deletedTargetType = null;
      deletedTargetId = null;

      const doc = await Rating.findById(rid).session(session);
      if (!doc) {
        throw new AppError("Rating not found", 404);
      }

      const isOwner = String(doc.userId) === String(userId);
      if (!isOwner && userRole !== Role.ADMIN) {
        throw new AppError("You are not allowed to delete this rating", 403);
      }

      const targetType = doc.targetType;
      const targetId = doc.targetId;
      await Rating.deleteOne({ _id: doc._id }, { session });

      deletedTargetType = targetType;
      deletedTargetId = targetId;
      summary = await recalculateTargetRating(targetType, targetId, session);
    });
  } finally {
    await session.endSession();
  }

  if (deletedTargetType === "store" && deletedTargetId) {
    await invalidateStoreCache(deletedTargetId);
  } else if (deletedTargetType === "product") {
    await invalidateProductCache();
  }

  return {
    message: "Rating deleted successfully",
    ...summary,
  };
};
