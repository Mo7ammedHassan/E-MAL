import Notification from "../model/notification.model";
import { INotification } from "../types/notification.types";
import { toObjectId } from "../../../utils/to-object-id.util";
import {
  buildDescendingKeysetClause,
  combineFilterWithClause,
  decodeKeysetCursor,
  encodeKeysetCursor,
} from "../../../utils/cursor-pagination.util";

export interface NotificationFeedResult {
  notifications: INotification[];
  hasMore: boolean;
  nextCursor: string | null;
}

const NOTIFICATION_PROJECTION =
  "recipientId title message type entityType entityId isRead readAt createdAt updatedAt";

export async function getNotifications(
  userId: string,
  page = 1,
  limit = 20,
  cursor?: string,
): Promise<NotificationFeedResult> {
  const recipientId = toObjectId(userId, "user id");
  const baseFilter: Record<string, unknown> = { recipientId };

  if (cursor) {
    const filter = combineFilterWithClause(
      baseFilter,
      buildDescendingKeysetClause(decodeKeysetCursor(cursor)),
    );
    const rows = (await Notification.find(filter as any)
      .select(NOTIFICATION_PROJECTION)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean()
      .exec()) as INotification[];

    const hasMore = rows.length > limit;
    const notifications = hasMore ? rows.slice(0, limit) : rows;
    const last = notifications[notifications.length - 1];
    return {
      notifications,
      hasMore,
      nextCursor:
        hasMore && last ? encodeKeysetCursor(last.createdAt, String(last._id)) : null,
    };
  }

  const skip = (page - 1) * limit;
  const rows = (await Notification.find(baseFilter as any)
    .select(NOTIFICATION_PROJECTION)
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit + 1)
    .lean()
    .exec()) as INotification[];

  const hasMore = rows.length > limit;
  const notifications = hasMore ? rows.slice(0, limit) : rows;
  const last = notifications[notifications.length - 1];
  return {
    notifications,
    hasMore,
    nextCursor:
      hasMore && last ? encodeKeysetCursor(last.createdAt, String(last._id)) : null,
  };
}
