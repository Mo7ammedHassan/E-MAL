import Notification from "../model/notification.model";
import { toObjectId } from "../../../utils/to-object-id.util";

export async function getUnreadCount(userId: string): Promise<number> {
  const recipientId = toObjectId(userId, "user id");
  return Notification.countDocuments({
    recipientId,
    isRead: false,
  } as any);
}
