import mongoose from "mongoose";
import bcrypt from "bcrypt";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import User, { Role } from "../models/user.model";
import createAuthTokens from "../../../utils/auth-tokens";
import LoginSession from "../models/loginSession.model";
import Cart from "../../cart/models/cart.model";
import WishList from "../../wish-list/models/wish-list.model";
import hashRefreshToken from "../../../utils/hash-refresh-token";

const registerUser = async (
  email: string,
  password: string,
  name: string,
  phone?: string,
  ip?: string | null,
  userAgent?: string | null,
) => {
  const sessionDb = await mongoose.startSession();
  try {
    let createdUser: any = null;
    let createdSession: any = null;
    let tokenResult: any = null;

    await sessionDb.withTransaction(async () => {
      const existingUser = await User.findOne({ email }).session(sessionDb);
      if (existingUser) {
        if (existingUser.isActive === false || existingUser.deletedAt !== null) {
          throw new AppError(
            "This account is deactivated. Please contact support.",
            403,
          );
        }
        throw new AppError("User already exists", 400);
      }

      const hashPassword = await bcrypt.hash(password, environment.BCRYPT_SALT);

      createdUser = await new User({
        email,
        hashPassword,
        name,
        role: Role.USER,
        ...(phone ? { phoneNumber: phone } : {}),
        tokenVersion: 0,
      }).save({ session: sessionDb });

      const userId = createdUser._id;
      const { token, refreshToken, expiresAt } = createAuthTokens(userId, 0);
      const hashedRefreshToken = hashRefreshToken(refreshToken);

      createdSession = await new LoginSession({
        refreshToken: hashedRefreshToken,
        expiresAt,
        userId,
        ip: ip || null,
        userAgent: userAgent || null,
        lastUsedAt: new Date(),
      }).save({ session: sessionDb });

      await new Cart({ userId }).save({ session: sessionDb });
      await new WishList({ userId }).save({ session: sessionDb });

      tokenResult = { token, refreshToken, expiresAt };
    });

    const result = tokenResult || {};

    return {
      token: result.token,
      refreshToken: result.refreshToken,
      expiresAt: result.expiresAt,
      user: createdUser,
      session: createdSession,
    };
  } finally {
    await sessionDb.endSession();
  }
};

export default registerUser;
