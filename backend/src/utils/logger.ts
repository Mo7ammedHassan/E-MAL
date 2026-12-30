import pino from "pino";
import pinoHttp from "pino-http";
import environment from "../config/environment";

export const logger = pino({
  level: environment.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      'req.headers["x-guest-session"]',
      'req.headers["x-kashier-signature"]',
      'req.headers["x-webhook-signature"]',
      'res.headers["set-cookie"]',
    ],
    censor: "[REDACTED]",
  },
  base: {
    service: "e-mall-backend",
    env: environment.NODE_ENV,
  },
});

export const sanitizeLoggedUrl = (rawUrl?: string): string => {
  const rawPath = (rawUrl || "").split("?")[0];
  return rawPath.replace(
    /^(\/auth\/reset-password\/)[^/]+/i,
    "$1[REDACTED]",
  );
};

export const httpLogger = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) => {
      const normalizedPath =
        (req.url || "").split("?")[0].replace(/\/+$/, "") || "/";
      return normalizedPath === "/health" || normalizedPath === "/ready";
    },
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return "error";
    if (res.statusCode >= 400) return "warn";
    return "info";
  },
  serializers: {
    req: (req) => ({
      id: req.id,
      method: req.method,
      url: sanitizeLoggedUrl(req.url),
      remoteAddress: req.remoteAddress,
    }),
    res: (res) => ({
      statusCode: res.statusCode,
    }),
  },
});

export default logger;
