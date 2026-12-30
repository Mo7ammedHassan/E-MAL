import { NextFunction, Request, Response } from "express";
import AppError from "../../../utils/app-error";
import {
  deletePushSubscription,
  listPushSubscriptions,
  upsertPushSubscription,
} from "../services/push-subscription.service";

export const registerPushSubscriptionHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await upsertPushSubscription(
      userId,
      req.body,
      (req.headers["user-agent"] as string) || null,
    );

    res.status(201).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};

export const listPushSubscriptionsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const subscriptions = await listPushSubscriptions(userId);
    res.status(200).json({ status: "success", data: { subscriptions } });
  } catch (err) {
    next(err);
  }
};

export const deletePushSubscriptionHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const data = await deletePushSubscription(userId, String(req.params.id));
    res.status(200).json({ status: "success", data });
  } catch (err) {
    next(err);
  }
};
