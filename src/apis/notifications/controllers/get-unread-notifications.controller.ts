import { NextFunction, Request, Response, RequestHandler } from "express";
import AppError from "../../../utils/app-error";
import { mapNotificationResponse } from "../../../utils/response-mappers";
import { getNotificationsQuerySchema } from "../validations/notification.validation";
import { getUnreadNotifications } from "../services";

export const getUnreadNotificationsHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const { page, limit, cursor } = getNotificationsQuerySchema.parse(req.query);
    const result = await getUnreadNotifications(
      String(userId),
      page,
      limit,
      cursor,
    );

    res.status(200).json({
      status: "success",
      data: {
        notifications: result.notifications.map(mapNotificationResponse),
        limit,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
        ...(cursor ? {} : { page }),
      },
    });
  } catch (err) {
    next(err);
  }
};
