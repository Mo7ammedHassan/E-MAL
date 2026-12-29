import Notification from "../model/notification.model";
import { INotification } from "../types/notification.types";
import { toObjectId } from "../../../utils/to-object-id.util";

export async function getUnreadNotifications(
  userId: string,
  page = 1,
  limit = 20,
): Promise<INotification[]> {
  const recipientId = toObjectId(userId, "user id");
  const skip = (page - 1) * limit;

  return Notification.find({ recipientId, isRead: false } as any)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean()
    .exec() as Promise<INotification[]>;
}
