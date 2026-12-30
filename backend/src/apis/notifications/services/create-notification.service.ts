import Notification from "../model/notification.model";
import {
  CreateNotificationInput,
  INotification,
} from "../types/notification.types";
import { emitNotificationToUser } from "../../../socket/socket.server";
import { toObjectId } from "../../../utils/to-object-id.util";
import { mapNotificationResponse } from "../../../utils/response-mappers";
import { dispatchExternalNotificationChannels } from "./external-notification.service";

export async function createNotification(
  input: CreateNotificationInput,
): Promise<INotification> {
  const recipientId = toObjectId(String(input.recipientId), "recipientId");
  const entityId = toObjectId(String(input.entityId), "entityId");

  const notification = await Notification.create({
    recipientId: recipientId as any,
    title: input.title,
    message: input.message,
    type: input.type,
    entityType: input.entityType,
    entityId: entityId as any,
  } as any);

  const mapped = mapNotificationResponse(notification);
  emitNotificationToUser(String(recipientId), mapped);
  if (!input.skipExternalChannels) {
    dispatchExternalNotificationChannels({
      ...mapped,
      message: input.externalMessage ?? mapped.message,
    });
  }

  return mapped as INotification;
}
