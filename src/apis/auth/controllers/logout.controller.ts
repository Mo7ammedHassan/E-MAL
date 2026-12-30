import { NextFunction, Request, RequestHandler, Response } from "express";
import { clearRefreshCookieOptions } from "../../../options/cookie-options";
import logoutUser from "../services/logout.service";

const logout: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const refreshToken = req.cookies?.refreshToken;

    if (typeof refreshToken === "string" && refreshToken.trim()) {
      await logoutUser(refreshToken);
    }

    res.clearCookie("refreshToken", clearRefreshCookieOptions);

    return res.status(200).json({
      status: "success",
      message: "Logged out successfully",
    });
  } catch (err: any) {
    next(err);
  }
};

export default logout;
