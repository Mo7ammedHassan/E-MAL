import crypto from "crypto";
import mongoose, { ObjectId } from "mongoose";
import hashWithCrypto from "../../../utils/hash-with-crypto";
import VerifyTokens, { TokenTypes } from "../models/verify-tokens.model";
import AppError from "../../../utils/app-error";

type TokenInputType = "verify" | "reset" | "phone_verify";

export const MAX_OTP_ATTEMPTS = 5;
export const MAX_OTP_RESENDS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

function mapType(t: TokenInputType): TokenTypes {
  switch (t) {
    case "verify":
      return TokenTypes.VERIFICATION;
    case "reset":
      return TokenTypes.PASSWORD_RESET;
    case "phone_verify":
      return TokenTypes.PHONE_VERIFICATION;
    default:
      throw new AppError("Invalid token type", 400);
  }
}

function generateRawToken(type: TokenInputType): string {
  return type === "reset"
    ? crypto.randomBytes(32).toString("hex")
    : crypto.randomInt(100000, 1000000).toString();
}

export async function createToken(
  userId: ObjectId,
  type: TokenInputType,
  expiresMinutes = 20,
) {
  const mappedType = mapType(type);
  const raw = generateRawToken(type);
  const hashed = hashWithCrypto(raw);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + expiresMinutes * 60 * 1000);

  const tokenDoc = await VerifyTokens.create({
    userId,
    token: hashed,
    type: mappedType,
    expiresAt,
    used: false,
    attempts: 0,
    resendCount: 0,
    lastSentAt: now,
  } as any);

  return { raw, tokenDoc };
}

export type IssueOrResendResult =
  | { skipped: true; reason: "cooldown" | "max_resends" }
  | { skipped: false; raw: string; tokenDoc: any };

export async function issueOrResendToken(
  userId: mongoose.Types.ObjectId | ObjectId | string,
  type: TokenInputType,
  expiresMinutes = 10,
  options: { silentLimit?: boolean } = {},
): Promise<IssueOrResendResult> {
  const mappedType = mapType(type);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + expiresMinutes * 60 * 1000);

  // Look at latest unexpired token (including used: true locked-out docs) so exhausting
  // 5 wrong attempts cannot reset the cooldown or MAX_OTP_RESENDS budget.
  const latest = await VerifyTokens.findOne({
    userId,
    type: mappedType,
    expiresAt: { $gt: now },
  } as any).sort({ createdAt: -1 });

  if (latest) {
    const lastSent = latest.lastSentAt || latest.createdAt;
    if (now.getTime() - new Date(lastSent).getTime() < OTP_RESEND_COOLDOWN_MS) {
      if (options.silentLimit) {
        return { skipped: true, reason: "cooldown" };
      }
      throw new AppError(
        "Please wait before requesting another verification code.",
        429,
      );
    }

    if ((latest.resendCount ?? 0) >= MAX_OTP_RESENDS) {
      if (options.silentLimit) {
        return { skipped: true, reason: "max_resends" };
      }
      throw new AppError(
        "Maximum resend attempts reached. Please try again later.",
        429,
      );
    }

    const raw = generateRawToken(type);
    const hashed = hashWithCrypto(raw);
    const cooldownCutoff = new Date(now.getTime() - OTP_RESEND_COOLDOWN_MS);

    const updated = await VerifyTokens.findOneAndUpdate(
      {
        _id: latest._id,
        userId,
        type: mappedType,
        resendCount: { $lt: MAX_OTP_RESENDS },
        $or: [
          { lastSentAt: { $lte: cooldownCutoff } },
          { lastSentAt: { $exists: false }, createdAt: { $lte: cooldownCutoff } },
        ],
      } as any,
      {
        $set: {
          token: hashed,
          expiresAt,
          used: false,
          attempts: 0,
          lastSentAt: now,
        },
        $inc: { resendCount: 1 },
      },
      { returnDocument: "after" },
    );

    if (!updated) {
      if (options.silentLimit) {
        return { skipped: true, reason: "cooldown" };
      }
      throw new AppError(
        "Please wait before requesting another verification code.",
        429,
      );
    }

    return { skipped: false, raw, tokenDoc: updated };
  }

  // Clean up only expired leftovers for this user+type before creating a new record.
  await VerifyTokens.deleteMany({
    userId,
    type: mappedType,
    expiresAt: { $lte: now },
  } as any);

  const raw = generateRawToken(type);
  const hashed = hashWithCrypto(raw);

  try {
    const tokenDoc = await VerifyTokens.create({
      userId,
      token: hashed,
      type: mappedType,
      expiresAt,
      used: false,
      attempts: 0,
      resendCount: 0,
      lastSentAt: now,
    } as any);

    return { skipped: false, raw, tokenDoc };
  } catch (err: any) {
    if (err?.code === 11000) {
      if (options.silentLimit) {
        return { skipped: true, reason: "cooldown" };
      }
      throw new AppError(
        "Please wait before requesting another verification code.",
        429,
      );
    }
    throw err;
  }
}

export async function verifyAndConsumeUserOtp(
  userId: mongoose.Types.ObjectId | ObjectId | string,
  rawCode: string,
  tokenType: TokenTypes = TokenTypes.VERIFICATION,
) {
  const now = new Date();
  const activeDoc = await VerifyTokens.findOne({
    userId,
    type: tokenType,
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
      type: tokenType,
      used: false,
      expiresAt: { $gt: now },
      attempts: { $lt: MAX_OTP_ATTEMPTS },
    } as any,
    { $inc: { attempts: 1 } },
    { returnDocument: "after" },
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
    type: tokenType,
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
    { returnDocument: "after" },
  );

  if (!tokenDoc) {
    throw new AppError("Invalid or expired reset token", 400);
  }

  return tokenDoc;
}

export default {
  createToken,
  issueOrResendToken,
  verifyAndConsumeUserOtp,
  consumeActiveResetToken,
};
