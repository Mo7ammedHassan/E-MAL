import mongoose from "mongoose";
import AppError from "../../../utils/app-error";
import createAuthTokens from "../../../utils/auth-tokens";
import hashRefreshToken from "../../../utils/hash-refresh-token";
import { verifyRefreshToken } from "../../../utils/jwt-verification";
import LoginSession from "../models/loginSession.model";
import User from "../models/user.model";
import { invalidateAuthUserCache } from "../../../services/cache-invalidation.util";
import { disconnectUserSockets } from "../../../socket/socket.server";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

const refreshAccessTokenAndRefreshToken = async (
  refreshToken: string,
  ip?: string | null,
  userAgent?: string | null,
) => {
  if (!refreshToken) {
    throw new AppError(
      "You are not logged in. Please log in to get access",
      401,
    );
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch (err: any) {
    if (err?.name === "TokenExpiredError") {
      throw new AppError("Refresh token has expired. Please log in again.", 401);
    }
    throw new AppError("Invalid refresh token", 401);
  }

  if (!decoded.id || !OBJECT_ID_HEX_REGEX.test(decoded.id)) {
    throw new AppError("Invalid refresh token", 401);
  }

  const user = await User.findById(decoded.id);
  if (!user || user.isActive !== true || user.deletedAt !== null) {
    throw new AppError(
      "Your account is inactive or no longer exists. Please contact support.",
      401,
    );
  }

  const currentTokenVersion = user.tokenVersion ?? 0;
  if ((decoded.tokenVersion ?? -1) !== currentTokenVersion) {
    throw new AppError("Your session has been revoked. Please log in again.", 401);
  }

  const hmacHash = hashRefreshToken(refreshToken);
  const now = new Date();
  let lastTxNow = now;

  let rotatedTokens: {
    token: string;
    refreshToken: string;
    expiresAt: Date;
  } | null = null;

  const sessionDb = await mongoose.startSession();
  try {
    await sessionDb.withTransaction(async () => {
      rotatedTokens = null;
      const txNow = new Date();
      lastTxNow = txNow;
      // Atomic rotation: revoke old active unexpired session and create replacement together.
      const session = await LoginSession.findOneAndUpdate(
        {
          refreshToken: hmacHash,
          userId: user._id,
          revokedAt: null,
          expiresAt: { $gt: txNow },
        },
        { $set: { revokedAt: txNow, lastUsedAt: txNow } },
        { returnDocument: "after", session: sessionDb },
      );

      if (!session) {
        return;
      }

      const issued = createAuthTokens(user._id, currentTokenVersion);
      const hashedNewRefresh = hashRefreshToken(issued.refreshToken);

      await new LoginSession({
        refreshToken: hashedNewRefresh,
        expiresAt: issued.expiresAt,
        userId: user._id,
        ip: ip || null,
        userAgent: userAgent || null,
        lastUsedAt: txNow,
      }).save({ session: sessionDb });

      rotatedTokens = issued;
    });
  } finally {
    await sessionDb.endSession();
  }

  if (!rotatedTokens) {
    // Check reuse / expiry outside transaction so reuse revocation always persists.
    const existing = await LoginSession.findOne({
      refreshToken: hmacHash,
      userId: user._id,
    });

    if (existing) {
      if (existing.revokedAt !== null) {
        await Promise.all([
          LoginSession.updateMany(
            { userId: user._id, revokedAt: null },
            { $set: { revokedAt: new Date() } },
          ),
          User.updateOne(
            { _id: user._id },
            { $inc: { tokenVersion: 1 } },
          ),
        ]);
        await invalidateAuthUserCache(user._id);
        disconnectUserSockets(String(user._id));
        throw new AppError(
          "Refresh token reuse detected. All sessions revoked.",
          401,
        );
      }

      if (existing.expiresAt <= lastTxNow) {
        throw new AppError(
          "Refresh token has expired. Please log in again.",
          401,
        );
      }
    }

    throw new AppError("Invalid refresh token", 401);
  }

  const tokens = rotatedTokens as {
    token: string;
    refreshToken: string;
    expiresAt: Date;
  };

  return {
    token: tokens.token,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
    user,
  };
};

export default refreshAccessTokenAndRefreshToken;
