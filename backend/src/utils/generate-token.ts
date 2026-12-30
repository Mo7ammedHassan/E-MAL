import crypto from "crypto";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongoose";

export type AuthTokenType = "access" | "refresh";

const generateToken = (
  id: ObjectId | string,
  secretKey: string,
  expiresIn: string,
  type: AuthTokenType,
  tokenVersion = 0,
): string => {
  return jwt.sign({ id: String(id), type, tokenVersion }, secretKey, {
    algorithm: "HS256",
    expiresIn: expiresIn as jwt.SignOptions["expiresIn"],
    jwtid: crypto.randomUUID(),
  });
};

export default generateToken;
