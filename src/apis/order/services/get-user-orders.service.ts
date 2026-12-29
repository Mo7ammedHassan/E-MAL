import { ObjectId } from "mongoose";
import Order from "../models/order.model";
import { mapOrderResponse } from "../../../utils/response-mappers";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildPaginationMeta,
  PaginationInput,
  resolvePagination,
} from "../../../utils/pagination.util";
import {
  buildDescendingKeysetClause,
  combineFilterWithClause,
  decodeKeysetCursor,
  encodeKeysetCursor,
} from "../../../utils/cursor-pagination.util";

export const getUserOrders = async (
  userId: ObjectId | string,
  pagination?: PaginationInput & { cursor?: string },
) => {
  const uid = toObjectId(String(userId), "userId");
  const { page, limit, skip } = resolvePagination(pagination);
  const baseFilter = { userId: uid } as Record<string, unknown>;

  if (pagination?.cursor) {
    const decoded = decodeKeysetCursor(pagination.cursor);
    const filter = combineFilterWithClause(
      baseFilter,
      buildDescendingKeysetClause(decoded),
    );
    const rows = await Order.find(filter as any)
      .select("-__v -payment.processedWebhookEventIds")
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced[sliced.length - 1];

    return {
      orders: sliced.map((order) => mapOrderResponse(order)),
      limit,
      hasMore,
      nextCursor:
        hasMore && last ? encodeKeysetCursor(last.createdAt, last._id) : null,
    };
  }

  const [orders, total] = await Promise.all([
    Order.find(baseFilter as any)
      .select("-__v -payment.processedWebhookEventIds")
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(baseFilter as any),
  ]);

  const meta = buildPaginationMeta(total, page, limit);
  const hasMore = page * limit < total;
  const last = orders[orders.length - 1];

  return {
    orders: orders.map((order) => mapOrderResponse(order)),
    ...meta,
    hasMore,
    nextCursor:
      hasMore && last ? encodeKeysetCursor(last.createdAt, last._id) : null,
  };
};
