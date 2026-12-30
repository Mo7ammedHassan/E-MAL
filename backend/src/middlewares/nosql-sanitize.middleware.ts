import { NextFunction, Request, Response } from "express";
import AppError from "../utils/app-error";

const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DEPTH = 20;

const isForbiddenKey = (key: string): boolean =>
  FORBIDDEN_PROTO_KEYS.has(key) || key.startsWith("$") || key.includes(".");

const hasForbiddenBodyKey = (
  value: unknown,
  seen: WeakSet<object>,
  depth = 0,
): boolean => {
  if (!value || typeof value !== "object") return false;
  if (depth > MAX_DEPTH) return true;
  if (seen.has(value)) return false;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasForbiddenBodyKey(value[i], seen, depth + 1)) return true;
    }
    return false;
  }

  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (isForbiddenKey(key)) return true;
    if (
      hasForbiddenBodyKey(
        (value as Record<string, unknown>)[key],
        seen,
        depth + 1,
      )
    ) {
      return true;
    }
  }
  return false;
};

const isForbiddenQueryKey = (key: string): boolean => {
  if (isForbiddenKey(key)) return true;
  // Also catch bracketed keys parsed flat under Express 5's `simple` query parser (e.g. search[$ne], __proto__[x]).
  const parts = key.split(/[\[\]]/).filter(Boolean);
  return parts.some((part) => isForbiddenKey(part));
};

const hasForbiddenQuery = (query: unknown): boolean => {
  if (!query || typeof query !== "object") return false;
  for (const key of Object.keys(query as Record<string, unknown>)) {
    if (isForbiddenQueryKey(key)) return true;
    const val = (query as Record<string, unknown>)[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item !== null && typeof item === "object") return true;
      }
    } else if (val !== null && typeof val === "object") {
      // Blocks nested operator objects such as ?email[$ne]=1 (read-only check; never reassigns req.query).
      return true;
    }
  }
  return false;
};

/**
 * Global NoSQL operator & prototype-pollution key guard.
 * Inspects object keys only (string values such as "$50" or emails with "." remain allowed).
 * Express 5 compatible: reads `req.query` without reassigning it.
 */
const nosqlSanitize = (req: Request, _res: Response, next: NextFunction) => {
  // Skip raw-body scan on payment webhooks so signature verification runs first
  // (webhook payloads may include benign dotted keys like "card.brand" and are strictly whitelisted post-HMAC).
  const isPaymentWebhook =
    req.method === "POST" && req.path === "/payments/webhook";

  if (!isPaymentWebhook && req.body && typeof req.body === "object") {
    if (hasForbiddenBodyKey(req.body, new WeakSet<object>())) {
      return next(new AppError("Invalid request payload: forbidden key", 400));
    }
  }

  if (hasForbiddenQuery(req.query)) {
    return next(new AppError("Invalid query parameter", 400));
  }

  if (req.params && typeof req.params === "object") {
    for (const key of Object.keys(req.params)) {
      if (isForbiddenKey(key)) {
        return next(new AppError("Invalid route parameter", 400));
      }
    }
  }

  next();
};

export default nosqlSanitize;
