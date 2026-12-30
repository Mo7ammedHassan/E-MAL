import Notification from "../model/notification.model";
import AppError from "../../../utils/app-error";
import { INotification } from "../types/notification.types";
import { toObjectId } from "../../../utils/to-object-id.util";

export async function markAsRead(
  userId: string,
  notificationId: string,
): Promise<INotification> {
  const recipientId = toObjectId(userId, "user id");
  const id = toObjectId(notificationId, "notification id");

  // Only set readAt on the unread -> read transition so existing readAt is preserved.
  const updated = (await Notification.findOneAndUpdate(
    { _id: id, recipientId, isRead: false } as any,
    { $set: { isRead: true, readAt: new Date() } },
    { returnDocument: "after" },
  )
    .lean()
    .exec()) as INotification | null;

  if (updated) {
    return updated;
  }

  const existing = (await Notification.findOne({ _id: id, recipientId } as any)
    .lean()
    .exec()) as INotification | null;

  if (!existing) {
    throw new AppError("Notification not found", 404);
  }

  return existing;
}
