import { ObjectId } from "mongoose";
import {
  NotificationEntityType,
  NotificationEventType,
} from "../constants/notification.constants";

export interface INotification {
  _id: ObjectId;
  recipientId: ObjectId;
  title: string;
  message: string;
  type: NotificationEventType;
  entityType: NotificationEntityType;
  entityId: ObjectId;
  isRead: boolean;
  readAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateNotificationInput {
  recipientId: ObjectId | string;
  title: string;
  message: string;
  type: NotificationEventType;
  entityType: NotificationEntityType;
  entityId: ObjectId | string;
  /** Safe override text sent to external Email/Web Push channels (prevents leaking OTPs). */
  externalMessage?: string;
  /** When true, keep this notification strictly in-app (never dispatch Email or Web Push). */
  skipExternalChannels?: boolean;
}
