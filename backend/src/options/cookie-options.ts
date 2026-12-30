import { CookieOptions } from "express";
import environment from "../config/environment";

export const getRefreshCookieOptions = (): CookieOptions => ({
  maxAge: environment.REFRESH_TOKEN_EXPIRES,
  httpOnly: true,
  sameSite: "strict",
  secure: environment.NODE_ENV === "production",
});

export const clearRefreshCookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: "strict",
  secure: environment.NODE_ENV === "production",
};
