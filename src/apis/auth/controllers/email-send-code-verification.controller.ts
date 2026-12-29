import { NextFunction, Request, RequestHandler, Response } from "express";
import emailSendCodeVerificationService from "../services/email-send-code-verification.service";

const sendCodeEmailVerification: RequestHandler<
  {},
  { status: string; message: string },
  { email: string }
> = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await emailSendCodeVerificationService(req.body.email);

    return res.status(200).json({
      status: "success",
      message: "If the account is eligible, a verification code has been sent.",
    });
  } catch (err: any) {
    next(err);
  }
};

export default sendCodeEmailVerification;
