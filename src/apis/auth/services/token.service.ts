import crypto from "crypto";
import mongoose, { ObjectId } from "mongoose";
import hashWithCrypto from "../../../utils/hash-with-crypto";
import VerifyTokens, { TokenTypes } from "../models/verify-tokens.model";
import AppError from "../../../utils/app-error";

type TokenInputType = "verify" | "reset";

export const MAX_OTP_ATTEMPTS = 5;

function mapType(t: TokenInputType): TokenTypes {
  switch (t) {
    case "verify":
      return TokenTypes.VERIFICATION;
    case "reset":
      return TokenTypes.PASSWORD_RESET;
    default:
      return TokenTypes.VERIFICATION;
  }
}

export async function createToken(
  userId: ObjectId,
  type: TokenInputType,
  expiresMinutes = 20,
) {
  if (type !== "verify" && type !== "reset") {
    throw new AppError("Invalid type", 400);
  }

  const raw =
    type === "reset"
      ? crypto.randomBytes(32).toString("hex")
      : crypto.randomInt(100000, 1000000).toString();

  const hashed = hashWithCrypto(raw);
  const expiresAt = new Date(Date.now() + expiresMinutes * 60 * 1000);

  const tokenDoc = await VerifyTokens.create({
    userId,
    token: hashed,
    type: mapType(type),
    expiresAt,
    used: false,
    attempts: 0,
  } as any);

  return { raw, tokenDoc };
}

export async function verifyAndConsumeUserOtp(
  userId: mongoose.Types.ObjectId | ObjectId | string,
  rawCode: string,
) {
  const now = new Date();
  const activeDoc = await VerifyTokens.findOne({
    userId,
    type: TokenTypes.VERIFICATION,
    used: false,
    expiresAt: { $gt: now },
  } as any).sort({ createdAt: -1 });

  if (!activeDoc || String(activeDoc.userId) !== String(userId)) {
    throw new AppError("Invalid or expired verification code", 400);
  }

  // Atomically reserve an attempt BEFORE comparing to eliminate concurrent brute-force TOCTOU races.
  const reserved = await VerifyTokens.findOneAndUpdate(
    {
      _id: activeDoc._id,
      userId,
      type: TokenTypes.VERIFICATION,
      used: false,
      expiresAt: { $gt: now },
      attempts: { $lt: MAX_OTP_ATTEMPTS },
    } as any,
    { $inc: { attempts: 1 } },
    { new: true },
  );

  if (!reserved) {
    await VerifyTokens.updateOne(
      { _id: activeDoc._id, userId } as any,
      { $set: { used: true } },
    );
    throw new AppError(
      "Too many invalid verification attempts. Please request a new code.",
      429,
    );
  }

  const expectedBuf = Buffer.from(reserved.token, "hex");
  const candidateBuf = Buffer.from(hashWithCrypto(rawCode), "hex");
  const isMatch =
    expectedBuf.length === candidateBuf.length &&
    crypto.timingSafeEqual(expectedBuf, candidateBuf);

  if (!isMatch) {
    if ((reserved.attempts ?? 0) >= MAX_OTP_ATTEMPTS) {
      await VerifyTokens.updateOne(
        { _id: reserved._id, userId } as any,
        { $set: { used: true } },
      );
      throw new AppError(
        "Too many invalid verification attempts. Please request a new code.",
        429,
      );
    }
    throw new AppError("Invalid or expired verification code", 400);
  }

  const consumed = await VerifyTokens.findOneAndDelete({
    _id: reserved._id,
    userId,
    type: TokenTypes.VERIFICATION,
    used: false,
    expiresAt: { $gt: new Date() },
  } as any);

  if (!consumed) {
    throw new AppError("Invalid or expired verification code", 400);
  }

  return consumed;
}

export async function consumeActiveResetToken(rawToken: string) {
  const hashed = hashWithCrypto(rawToken);
  const tokenDoc = await VerifyTokens.findOneAndUpdate(
    {
      token: hashed,
      type: TokenTypes.PASSWORD_RESET,
      used: false,
      expiresAt: { $gt: new Date() },
    },
    { $set: { used: true, verifiedAt: new Date() } },
    { new: true },
  );

  if (!tokenDoc) {
    throw new AppError("Invalid or expired reset token", 400);
  }

  return tokenDoc;
}

export default {
  createToken,
  verifyAndConsumeUserOtp,
  consumeActiveResetToken,
};
