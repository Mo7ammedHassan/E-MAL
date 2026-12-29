import mongoose, { ObjectId } from "mongoose";
import User from "../models/user.model";
import { TokenTypes } from "../models/verify-tokens.model";
import AppError from "../../../utils/app-error";
import { issueOrResendToken, verifyAndConsumeUserOtp } from "./token.service";
import { sendSms, SmsChannel } from "./sms.service";

export async function sendPhoneVerificationCode(
  userId: mongoose.Types.ObjectId | ObjectId | string,
  channel: SmsChannel = "sms",
) {
  const user = await User.findById(userId).select(
    "phoneNumber isPhoneVerified isActive deletedAt",
  );

  if (!user || user.isActive !== true || user.deletedAt !== null) {
    throw new AppError("User account is not active", 404);
  }

  if (!user.phoneNumber || !user.phoneNumber.trim()) {
    throw new AppError("No phone number is associated with this account", 400);
  }

  if (user.isPhoneVerified === true) {
    throw new AppError("Phone number is already verified", 400);
  }

  const issued = await issueOrResendToken(user._id, "phone_verify", 10);
  if (issued.skipped) {
    throw new AppError(
      "Please wait before requesting another verification code.",
      429,
    );
  }

  await sendSms({
    to: user.phoneNumber,
    message: `Your E-Mall verification code is: ${issued.raw}`,
    channel,
  });

  return {
    channel,
    resendCount: issued.tokenDoc.resendCount ?? 0,
    expiresAt: issued.tokenDoc.expiresAt,
  };
}

export async function verifyUserPhone(
  userId: mongoose.Types.ObjectId | ObjectId | string,
  verifyCode: string,
) {
  const user = await User.findById(userId).select(
    "phoneNumber isPhoneVerified isActive deletedAt",
  );

  if (!user || user.isActive !== true || user.deletedAt !== null) {
    throw new AppError("User account is not active", 404);
  }

  if (user.isPhoneVerified === true) {
    throw new AppError("Phone number is already verified", 400);
  }

  await verifyAndConsumeUserOtp(
    user._id,
    verifyCode,
    TokenTypes.PHONE_VERIFICATION,
  );

  await User.updateOne(
    { _id: user._id },
    { $set: { isPhoneVerified: true } },
  );

  return { isPhoneVerified: true };
}
