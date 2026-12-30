import { ObjectId } from "mongoose";
import PushSubscription from "../model/push-subscription.model";
import AppError from "../../../utils/app-error";
import { toObjectId } from "../../../utils/to-object-id.util";
import { RegisterPushSubscriptionInput } from "../validations/notification.validation";

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;

export async function upsertPushSubscription(
  userId: ObjectId | string,
  input: RegisterPushSubscriptionInput,
  userAgent?: string | null,
) {
  const uid = toObjectId(String(userId), "userId");

  // Prevent shared-device cross-user leakage: deactivate this endpoint for any previous owner.
  await PushSubscription.updateMany(
    { endpoint: input.endpoint, userId: { $ne: uid }, isActive: true } as any,
    { $set: { isActive: false } },
  );

  const existing = await PushSubscription.findOne({
    userId: uid,
    endpoint: input.endpoint,
  } as any)
    .select("_id")
    .lean();

  if (!existing) {
    const activeCount = await PushSubscription.countDocuments({
      userId: uid,
      isActive: true,
    } as any);
    if (activeCount >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      throw new AppError(
        `Maximum of ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} active push subscriptions reached`,
        400,
      );
    }
  }

  const setFields: Record<string, unknown> = {
    keys: input.keys,
    isActive: true,
  };
  if (userAgent) {
    setFields.userAgent = String(userAgent).slice(0, 500);
  }

  const saved = await PushSubscription.findOneAndUpdate(
    { userId: uid, endpoint: input.endpoint } as any,
    {
      $set: setFields,
      $setOnInsert: {
        userId: uid,
        endpoint: input.endpoint,
      },
    },
    { upsert: true, returnDocument: "after" },
  )
    .select("_id endpoint isActive userAgent createdAt updatedAt")
    .lean();

  return saved;
}

export async function listPushSubscriptions(userId: ObjectId | string) {
  const uid = toObjectId(String(userId), "userId");
  return PushSubscription.find({ userId: uid, isActive: true } as any)
    .select("_id endpoint isActive userAgent createdAt updatedAt")
    .sort({ createdAt: -1 })
    .lean();
}

export async function deletePushSubscription(
  userId: ObjectId | string,
  subscriptionId: string,
) {
  const uid = toObjectId(String(userId), "userId");
  const sid = toObjectId(subscriptionId, "subscriptionId");

  const deleted = await PushSubscription.findOneAndDelete({
    _id: sid,
    userId: uid,
  } as any)
    .select("_id")
    .lean();

  if (!deleted) {
    throw new AppError("Push subscription not found", 404);
  }

  return { deleted: true, _id: deleted._id };
}
