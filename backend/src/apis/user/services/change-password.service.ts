import mongoose, { ObjectId } from "mongoose";
import bcrypt from "bcrypt";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import User from "../../auth/models/user.model";
import LoginSession from "../../auth/models/loginSession.model";
import createAuthTokens from "../../../utils/auth-tokens";
import hashRefreshToken from "../../../utils/hash-refresh-token";
import { invalidateAuthUserCache } from "../../../services/cache-invalidation.util";
import { disconnectUserSockets } from "../../../socket/socket.server";

const changePassword = async (
  id: ObjectId,
  oldPassword: string,
  newPassword: string,
  confirmNewPassword: string,
  ip?: string | null,
  userAgent?: string | null,
) => {
  if (oldPassword === newPassword) {
    throw new AppError(
      "New password cannot be the same as the old password",
      400,
    );
  }

  if (newPassword !== confirmNewPassword) {
    throw new AppError("New password and confirm password do not match", 400);
  }

  const user = await User.findById(id).select("+hashPassword");

  if (!user || user.isActive !== true || user.deletedAt !== null) {
    throw new AppError("User account is not available", 401);
  }

  const isPasswordMatch = await bcrypt.compare(oldPassword, user.hashPassword);
  if (!isPasswordMatch) {
    throw new AppError("Invalid old password", 401);
  }

  const hashedPassword = await bcrypt.hash(
    newPassword,
    environment.BCRYPT_SALT,
  );

  const now = new Date();
  let issuedTokens: {
    token: string;
    refreshToken: string;
    expiresAt: Date;
  } | null = null;

  const sessionDb = await mongoose.startSession();
  try {
    await sessionDb.withTransaction(async () => {
      const updatedUser = await User.findOneAndUpdate(
        { _id: user._id, isActive: true, deletedAt: null },
        {
          $set: { hashPassword: hashedPassword, passwordChangedAt: now },
          $inc: { tokenVersion: 1 },
        },
        { returnDocument: "after", session: sessionDb },
      );

      if (!updatedUser) {
        throw new AppError("User account is not available", 401);
      }

      const issued = createAuthTokens(
        updatedUser._id,
        updatedUser.tokenVersion ?? 1,
      );
      const hashedRefreshToken = hashRefreshToken(issued.refreshToken);

      await LoginSession.updateMany(
        { userId: updatedUser._id, revokedAt: null },
        { $set: { revokedAt: now } },
        { session: sessionDb },
      );

      await new LoginSession({
        refreshToken: hashedRefreshToken,
        expiresAt: issued.expiresAt,
        userId: updatedUser._id,
        ip: ip || null,
        userAgent: userAgent || null,
        lastUsedAt: now,
      }).save({ session: sessionDb });

      issuedTokens = issued;
    });
  } finally {
    await sessionDb.endSession();
  }

  if (!issuedTokens) {
    throw new AppError("Failed to change password", 500);
  }

  await invalidateAuthUserCache(user._id);
  disconnectUserSockets(String(user._id));

  return issuedTokens as {
    token: string;
    refreshToken: string;
    expiresAt: Date;
  };
};

export default changePassword;
