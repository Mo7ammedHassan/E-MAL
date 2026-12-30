import { NextFunction, Request, Response } from "express";
import AppError from "../../../utils/app-error";
import {
  sendPhoneVerificationCode,
  verifyUserPhone,
} from "../services/phone-verification.service";

export const sendPhoneVerificationHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const channel = req.body?.channel === "whatsapp" ? "whatsapp" : "sms";
    const result = await sendPhoneVerificationCode(userId, channel);

    res.status(200).json({
      status: "success",
      message: "Verification code sent",
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const verifyPhoneHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const result = await verifyUserPhone(userId, String(req.body.verifyCode));

    res.status(200).json({
      status: "success",
      message: "Phone number verified successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
};
