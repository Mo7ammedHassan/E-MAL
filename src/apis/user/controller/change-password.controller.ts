import { NextFunction, Request, RequestHandler, Response } from "express";
import changePasswordLogic from "../services/change-password.service";
import AppError from "../../../utils/app-error";
import { getRefreshCookieOptions } from "../../../options/cookie-options";

const changePassword: RequestHandler<
  {},
  { status: string; message: string; token: string },
  { oldPassword: string; newPassword: string; confirmNewPassword: string }
> = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { oldPassword, newPassword, confirmNewPassword } = req.body;
    const id = req.user?.id;

    if (!id) {
      throw new AppError("Please login", 401);
    }

    if (!oldPassword || !newPassword || !confirmNewPassword) {
      throw new AppError("Missing required fields", 400);
    }

    const result = await changePasswordLogic(
      id,
      oldPassword,
      newPassword,
      confirmNewPassword,
      req.ip,
      (req.headers["user-agent"] as string) || null,
    );

    res.cookie("refreshToken", result.refreshToken, getRefreshCookieOptions());

    return res.status(200).json({
      status: "success",
      message: "Password changed successfully",
      token: result.token,
    });
  } catch (err: any) {
    next(err);
  }
};

export default changePassword;
