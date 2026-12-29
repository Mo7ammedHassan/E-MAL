import rateLimit from "express-rate-limit";

const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const createAuthLimiter = (
  max = 5,
  windowMs = DEFAULT_WINDOW_MS,
  message = "Too many requests from this IP, please try again later.",
) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      status: "fail",
      message,
    },
  });

// Default factory helper for backward compatibility (prefer per-route instances via createAuthLimiter).
export const authSensitiveLimiter = createAuthLimiter(5);

// Higher limit for token refresh endpoint to avoid blocking legitimate clients.
export const refreshLimiter = createAuthLimiter(
  100,
  DEFAULT_WINDOW_MS,
  "Too many refresh requests, slow down.",
);

export default createAuthLimiter;
