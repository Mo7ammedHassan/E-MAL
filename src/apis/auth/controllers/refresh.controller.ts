import { NextFunction, Request, Response } from "express";
import refreshAccessTokenAndRefreshToken from "../services/refresh.service";
import {
  clearRefreshCookieOptions,
  getRefreshCookieOptions,
} from "../../../options/cookie-options";
import { mapUserResponse } from "../../../utils/response-mappers";

const refreshToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const incomingToken = req.cookies?.refreshToken;

    const {
      token,
      refreshToken: newRefreshToken,
      user,
    } = await refreshAccessTokenAndRefreshToken(
      incomingToken,
      req.ip,
      (req.headers["user-agent"] as string) || null,
    );

    res.cookie("refreshToken", newRefreshToken, getRefreshCookieOptions());

    res.status(200).json({
      status: "success",
      token,
      data: {
        user: mapUserResponse(user),
      },
    });
  } catch (err: any) {
    if (err?.statusCode === 401) {
      res.clearCookie("refreshToken", clearRefreshCookieOptions);
    }
    next(err);
  }
};

export default refreshToken;
