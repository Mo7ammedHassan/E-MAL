import mongoose from "mongoose";
import AppError from "./app-error";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
export const MAX_CURSOR_LENGTH = 256;

export interface DecodedKeysetCursor {
  createdAt: Date;
  id: mongoose.Types.ObjectId;
}

export const encodeKeysetCursor = (
  createdAt: Date | string,
  id: mongoose.Types.ObjectId | string,
): string => {
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    throw new AppError("Cannot encode cursor with invalid createdAt", 500);
  }
  const payload = JSON.stringify({
    createdAt: date.toISOString(),
    id: String(id),
  });
  return Buffer.from(payload, "utf8").toString("base64url");
};

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

export const decodeKeysetCursor = (rawCursor: string): DecodedKeysetCursor => {
  const trimmed = String(rawCursor || "").trim();
  if (!trimmed || trimmed.length > MAX_CURSOR_LENGTH || !BASE64URL_REGEX.test(trimmed)) {
    throw new AppError("Invalid pagination cursor", 400);
  }

  let parsed: unknown;
  try {
    const json = Buffer.from(trimmed, "base64url").toString("utf8");
    parsed = JSON.parse(json);
  } catch {
    throw new AppError("Invalid pagination cursor", 400);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError("Invalid pagination cursor", 400);
  }

  const keys = Object.keys(parsed as Record<string, unknown>);
  if (keys.length !== 2 || !keys.includes("createdAt") || !keys.includes("id")) {
    throw new AppError("Invalid pagination cursor", 400);
  }

  const { createdAt, id } = parsed as { createdAt?: unknown; id?: unknown };
  if (typeof createdAt !== "string" || typeof id !== "string") {
    throw new AppError("Invalid pagination cursor", 400);
  }
  if (!OBJECT_ID_HEX_REGEX.test(id)) {
    throw new AppError("Invalid pagination cursor", 400);
  }
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAt) {
    throw new AppError("Invalid pagination cursor", 400);
  }

  return {
    createdAt: date,
    id: new mongoose.Types.ObjectId(id),
  };
};

export const buildDescendingKeysetClause = (cursor: DecodedKeysetCursor) => ({
  $or: [
    { createdAt: { $lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
  ],
});

export const combineFilterWithClause = (
  baseFilter: Record<string, unknown>,
  clause: Record<string, unknown>,
): Record<string, unknown> => {
  if (baseFilter.$and && Array.isArray(baseFilter.$and)) {
    return {
      ...baseFilter,
      $and: [...baseFilter.$and, clause],
    };
  }
  if (baseFilter.$or) {
    return {
      $and: [baseFilter, clause],
    };
  }
  return {
    ...baseFilter,
    ...clause,
  };
};

export const parseOptionalCursor = (query: unknown): string | undefined => {
  if (!query || typeof query !== "object") return undefined;
  const raw = (query as Record<string, unknown>).cursor;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new AppError("Invalid pagination cursor", 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_CURSOR_LENGTH) {
    throw new AppError("Invalid pagination cursor", 400);
  }
  return trimmed;
};
