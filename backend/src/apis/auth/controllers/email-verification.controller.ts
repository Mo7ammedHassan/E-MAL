import { NextFunction, Request, RequestHandler, Response } from "express";
import AppError from "../../../utils/app-error";
import verifyEmailService from "../services/email-verification.service";

const emailVerification: RequestHandler<
  {},
  { status: string; message: string },
  { email: string; verifyCode: string }
> = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, verifyCode } = req.body;
    if (!verifyCode || !email) {
      throw new AppError("Missing verification code or email", 400);
    }

    await verifyEmailService(email, verifyCode);

    return res.status(200).json({
      status: "success",
      message: "Email verified successfully",
    });
  } catch (err: any) {
    next(err);
  }
};

export default emailVerification;
