import bcrypt from "bcrypt";
import LoginSession from "../models/loginSession.model";
import AppError from "../../../utils/app-error";
import createAuthTokens from "../../../utils/auth-tokens";
import hashRefreshToken from "../../../utils/hash-refresh-token";
import User from "../models/user.model";

// Equalizes timing when logging in with an unknown email address.
const DUMMY_PASSWORD_HASH =
  "$2b$10$CwTycUXWue0Thq9StjUM0uJ8uT8K6R1c0C8aC4M7xV3K8V0v2m2uW";

const loginUser = async (
  email: string,
  password: string,
  ip?: string | null,
  userAgent?: string | null,
) => {
  const user = await User.findOne({ email }).select("+hashPassword");
  if (!user) {
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    throw new AppError("Invalid email or password", 401);
  }

  const isPasswordMatch = await bcrypt.compare(password, user.hashPassword);
  if (!isPasswordMatch) {
    throw new AppError("Invalid email or password", 401);
  }

  if (user.isActive !== true || user.deletedAt !== null) {
    throw new AppError(
      "Your account is deactivated. Please contact support.",
      403,
    );
  }

  const { token, refreshToken, expiresAt } = createAuthTokens(
    user._id,
    user.tokenVersion ?? 0,
  );

  const hashedRefreshToken = hashRefreshToken(refreshToken);

  // Create a new session for this device (do not overwrite existing sessions).
  await LoginSession.create({
    refreshToken: hashedRefreshToken,
    expiresAt,
    userId: user._id,
    ip: ip || null,
    userAgent: userAgent || null,
    lastUsedAt: new Date(),
  });

  return { token, refreshToken, expiresAt, user };
};

export default loginUser;
