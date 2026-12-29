import crypto from "crypto";
import environment from "../config/environment";

const hashWithCrypto = (value: string): string => {
  const secret = environment.TOKEN_HASH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("TOKEN_HASH_SECRET is not configured properly.");
  }

  return crypto.createHmac("sha256", secret).update(value).digest("hex");
};

export default hashWithCrypto;
