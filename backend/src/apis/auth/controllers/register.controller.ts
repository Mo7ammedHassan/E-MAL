import { NextFunction, Request, RequestHandler, Response } from "express";
import { IRequestUser, IResponseUser } from "../types/register.types";
import registerUser from "../services/register.service";
import AppError from "../../../utils/app-error";
import { getRefreshCookieOptions } from "../../../options/cookie-options";
import { mapUserResponse } from "../../../utils/response-mappers";
import { extractGuestTokenFromRequest } from "../../../middlewares/auth-or-guest";
import { mergeGuestSessionIntoUser } from "../services/merge-guest-data.service";
import logger from "../../../utils/logger";

const register: RequestHandler<{}, { status: string; token: string; data: { user: IResponseUser } }, IRequestUser> = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email, password, name, phoneNumber } = req.body;

    if (!email || !password || !name) {
      throw new AppError("Missing required fields", 400);
    }

    const result = await registerUser(
      email,
      password,
      name,
      phoneNumber,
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
          "[GuestMerge] Failed merging guest session on register",
        );
      }
    }

    res.status(201).json({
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

export default register;
