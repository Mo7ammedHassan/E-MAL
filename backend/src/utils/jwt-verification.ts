import jwt from "jsonwebtoken";
import environment from "../config/environment";
import type { AuthTokenType } from "./generate-token";

export interface JwtAuthPayload {
  id: string;
  type: AuthTokenType;
  tokenVersion?: number;
  jti?: string;
  iat: number;
  exp: number;
}

export function verifyAuthToken(token: string): JwtAuthPayload {
  const payload = jwt.verify(token, environment.JWT_SECRET_KEY, {
    algorithms: ["HS256"],
  }) as JwtAuthPayload;

  if (!payload || payload.type !== "access" || typeof payload.id !== "string") {
    throw new jwt.JsonWebTokenError("Invalid token type");
  }

  return payload;
}

export function verifyRefreshToken(token: string): JwtAuthPayload {
  const payload = jwt.verify(token, environment.JWT_REFRESH_SECRET_KEY, {
    algorithms: ["HS256"],
  }) as JwtAuthPayload;

  if (!payload || payload.type !== "refresh" || typeof payload.id !== "string") {
    throw new jwt.JsonWebTokenError("Invalid token type");
  }

  return payload;
}
