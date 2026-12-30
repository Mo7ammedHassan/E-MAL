import { NextFunction, Request, Response } from "express";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import {
  createGuestSession,
  GUEST_SESSION_TTL_MS,
} from "../services/guest-session.service";
import { mergeGuestSessionIntoUser } from "../services/merge-guest-data.service";

export const getGuestCookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: environment.NODE_ENV === "production",
  maxAge: GUEST_SESSION_TTL_MS,
  path: "/",
});

export const createGuestSessionHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await createGuestSession(
      req.ip,
      (req.headers["user-agent"] as string) || null,
    );

    res.cookie("guestSession", result.guestToken, getGuestCookieOptions());

    res.status(201).json({
      status: "success",
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const mergeGuestSessionHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const headerToken =
      typeof req.headers["x-guest-session"] === "string"
        ? req.headers["x-guest-session"].trim()
        : "";
    const bodyToken =
      typeof req.body?.guestToken === "string"
        ? req.body.guestToken.trim()
        : "";
    const cookieToken =
      typeof req.cookies?.guestSession === "string"
        ? req.cookies.guestSession.trim()
        : "";

    const usedCookie = !headerToken && !bodyToken && Boolean(cookieToken);
    const guestToken = headerToken || bodyToken || cookieToken;

    const result = await mergeGuestSessionIntoUser(guestToken, userId);
    if (usedCookie && result.merged) {
      res.clearCookie("guestSession", { path: "/" });
    }

    res.status(200).json({
      status: "success",
      data: result,
    });
  } catch (err) {
    next(err);
  }
};
