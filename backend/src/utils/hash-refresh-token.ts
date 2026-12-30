import crypto from "crypto";
import environment from "../config/environment";

// Legacy SHA-256 hash retained only for explicit migration lookups on old DB rows.
export const legacyHash = (value: string): string => {
  return crypto.createHash("sha256").update(value).digest("hex");
};

// Always use HMAC-SHA256 keyed with TOKEN_HASH_SECRET (no silent unkeyed fallback).
export const hashRefreshToken = (value: string): string => {
  const secret = environment.TOKEN_HASH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("TOKEN_HASH_SECRET is not configured properly.");
  }

  return crypto.createHmac("sha256", secret).update(value).digest("hex");
};

export default hashRefreshToken;
