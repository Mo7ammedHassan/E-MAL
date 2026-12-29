import crypto from "crypto";
import hashWithCrypto from "../../../utils/hash-with-crypto";
import LoginSession from "../models/loginSession.model";

export const GUEST_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export async function createGuestSession(
  ip?: string | null,
  userAgent?: string | null,
) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const sessionToken = hashWithCrypto(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + GUEST_SESSION_TTL_MS);

  const session = await LoginSession.create({
    isGuest: true,
    sessionToken,
    ip: ip || null,
    userAgent: userAgent || null,
    lastUsedAt: now,
    expiresAt,
  } as any);

  return {
    guestToken: rawToken,
    sessionId: String(session._id),
    expiresAt,
  };
}
