import generateToken from "./generate-token";
import environment from "../config/environment";
import { ObjectId } from "mongoose";

export interface AuthTokens {
  token: string;
  refreshToken: string;
  expiresAt: Date;
}

const createAuthTokens = (
  userId: ObjectId | string,
  tokenVersion = 0,
): AuthTokens => {
  const token = generateToken(
    userId,
    environment.JWT_SECRET_KEY,
    environment.TOKEN_EXPIRES_STRING,
    "access",
    tokenVersion,
  );

  const expiresAt = new Date(Date.now() + environment.REFRESH_TOKEN_EXPIRES);

  const refreshToken = generateToken(
    userId,
    environment.JWT_REFRESH_SECRET_KEY,
    environment.REFRESH_TOKEN_EXPIRES_STRING,
    "refresh",
    tokenVersion,
  );

  return { token, refreshToken, expiresAt };
};

export default createAuthTokens;
