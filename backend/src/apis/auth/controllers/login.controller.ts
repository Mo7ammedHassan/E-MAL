import { NextFunction, Request, RequestHandler, Response } from "express";
import { getRefreshCookieOptions } from "../../../options/cookie-options";
import { IRequestUser, IResponseUser } from "../types/login.types";
import AppError from "../../../utils/app-error";
import { mapUserResponse } from "../../../utils/response-mappers";
import loginUser from "../services/login.service";
import { extractGuestTokenFromRequest } from "../../../middlewares/auth-or-guest";
import { mergeGuestSessionIntoUser } from "../services/merge-guest-data.service";
import logger from "../../../utils/logger";

const login: RequestHandler<{}, { status: string; token: string; data: { user: IResponseUser } }, IRequestUser> = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      throw new AppError("Missing required fields", 400);
    }

    const result = await loginUser(
      email,
      password,
      req.ip,
      (req.headers["user-agent"] as string) || null,
    );

    res.cookie("refreshToken", result.refreshToken, getRefreshCookieOptions());

    const guestToken = extractGuestTokenFromRequest(req);
    if (guestToken) {
      try {
        await mergeGuestSessionIntoUser(guestToken, result.user._id);
        res.clearCookie("guestSession", { path: "/" });
      } catch (mergeErr: any) {
        logger.error(
          { err: mergeErr?.message || String(mergeErr) },
          "[GuestMerge] Failed merging guest session on login",
        );
      }
    }

    res.status(200).json({
      status: "success",
      token: result.token,
      data: {
        user: mapUserResponse(result.user),
      },
    });
  } catch (err: any) {
    next(err);
  }
};

export default login;
