import bcrypt from "bcrypt";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import User from "../models/user.model";
import VerifyTokens from "../models/verify-tokens.model";
import logoutAllDevices from "./logoutAllDevices.service";
import { consumeActiveResetToken } from "./token.service";
import { invalidateAuthUserCache } from "../../../services/cache-invalidation.util";

const resetPassword = async (
  raw: string,
  newPassword: string,
  confirmNewPassword: string,
) => {
  if (newPassword !== confirmNewPassword) {
    throw new AppError("New password and confirm password do not match", 400);
  }

  // Atomically claim the reset token before slow bcrypt hashing to prevent TOCTOU reuse.
  const tokenDoc = await consumeActiveResetToken(raw);

  const user = await User.findById(tokenDoc.userId);
  if (!user) {
    await VerifyTokens.deleteOne({ _id: tokenDoc._id });
    throw new AppError("Invalid or expired reset token", 400);
  }

  if (user.isActive !== true || user.deletedAt !== null) {
    await VerifyTokens.deleteOne({ _id: tokenDoc._id });
    throw new AppError(
      "Your account is deactivated. Please contact support.",
      403,
    );
  }

  const hashedPassword = await bcrypt.hash(
    newPassword,
    environment.BCRYPT_SALT,
  );

  const updateResult = await User.updateOne(
    { _id: user._id, isActive: true, deletedAt: null },
    {
      $set: { hashPassword: hashedPassword, passwordChangedAt: new Date() },
      $inc: { tokenVersion: 1 },
    },
  );

  if (updateResult.matchedCount === 0) {
    await VerifyTokens.deleteOne({ _id: tokenDoc._id });
    throw new AppError(
      "Your account is deactivated. Please contact support.",
      403,
    );
  }

  await logoutAllDevices(String(user._id));
  await VerifyTokens.deleteOne({ _id: tokenDoc._id });
  await invalidateAuthUserCache(user._id);

  return true;
};

export default resetPassword;
