import { ObjectId } from "mongoose";

export interface ILoginSession {
  _id?: string;
  userId?: ObjectId | null;
  refreshToken?: string; // hashed (regular user sessions only)
  isGuest?: boolean;
  sessionToken?: string; // hashed (guest sessions only)
  ip?: string | null;
  userAgent?: string | null;
  lastUsedAt?: Date | null;
  expiresAt: Date;
  revokedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export default ILoginSession;
