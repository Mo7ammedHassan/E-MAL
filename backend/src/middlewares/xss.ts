import xss from "xss";
import { Request, Response, NextFunction } from "express";

const PASSWORD_FIELDS = new Set([
  "password",
  "oldPassword",
  "newPassword",
  "confirmPassword",
  "confirmNewPassword",
]);

const IGNORED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const sanitizeValue = (value: unknown, seen: WeakSet<object>): unknown => {
  if (typeof value === "string") {
    return xss(value);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  if (seen.has(value)) {
    return value;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (typeof item === "string") {
        value[i] = xss(item);
      } else if (item && typeof item === "object") {
        sanitizeValue(item, seen);
      }
    }
    return value;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (PASSWORD_FIELDS.has(key) || IGNORED_KEYS.has(key)) {
      continue;
    }

    const current = record[key];
    if (typeof current === "string") {
      record[key] = xss(current);
    } else if (current && typeof current === "object") {
      sanitizeValue(current, seen);
    }
  }

  return value;
};

const xssMiddleware = (req: Request, _res: Response, next: NextFunction) => {
  if (req.body && typeof req.body === "object") {
    sanitizeValue(req.body, new WeakSet<object>());
  }

  next();
};

export default xssMiddleware;
