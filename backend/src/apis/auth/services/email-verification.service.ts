import AppError from "../../../utils/app-error";
import User from "../models/user.model";
import { verifyAndConsumeUserOtp } from "./token.service";

async function emailVerification(email: string, verifyCode: string) {
  const user = await User.findOne({ email });
  if (
    !user ||
    user.isActive !== true ||
    user.deletedAt !== null ||
    user.isEmailVerified === true
  ) {
    throw new AppError("Invalid or expired verification code", 400);
  }

  await verifyAndConsumeUserOtp(user._id, verifyCode);

  await User.updateOne({ _id: user._id }, { $set: { isEmailVerified: true } });

  return true;
}

export default emailVerification;
