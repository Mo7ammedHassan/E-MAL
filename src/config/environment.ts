import dotenv from "dotenv";

dotenv.config();

const parsePositiveInt = (
  raw: string | undefined,
  fallback: number,
  name: string,
): number => {
  if (!raw || raw.trim() === "") {
    return fallback;
  }
  const trimmed = raw.split("#")[0].replace(/;+$/, "").trim();
  if (trimmed === "") {
    return fallback;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Environment variable ${name} must be a positive integer (received invalid value).`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(
      `Environment variable ${name} must be a positive integer.`,
    );
  }
  return parsed;
};

const parseNonNegativeNumber = (
  raw: string | undefined,
  fallback: number,
  name: string,
): number => {
  if (!raw || raw.trim() === "") {
    return fallback;
  }
  const trimmed = raw.split("#")[0].replace(/;+$/, "").trim();
  if (trimmed === "") {
    return fallback;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    throw new Error(
      `Environment variable ${name} must be a non-negative number with up to 2 decimal places.`,
    );
  }
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    !Number.isSafeInteger(Math.round(parsed * 100))
  ) {
    throw new Error(
      `Environment variable ${name} must be a safe non-negative number.`,
    );
  }
  return parsed;
};

const parseRate = (
  raw: string | undefined,
  fallback: number,
  name: string,
): number => {
  if (!raw || raw.trim() === "") {
    return fallback;
  }
  const trimmed = raw.split("#")[0].replace(/;+$/, "").trim();
  if (trimmed === "") {
    return fallback;
  }
  if (!/^\d+(?:\.\d{1,4})?$/.test(trimmed)) {
    throw new Error(
      `Environment variable ${name} must be a decimal rate between 0 and 1 (up to 4 decimal places).`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(
      `Environment variable ${name} must be between 0 and 1.`,
    );
  }
  return parsed;
};

const requireSecret = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value || value.length < 32) {
    throw new Error(
      `Environment variable ${name} is required and must be at least 32 characters long.`,
    );
  }
  return value;
};

const PORT = parsePositiveInt(process.env.PORT, 4000, "PORT");

const MONGODB_URI = process.env.MONGODB_URI;

const JWT_SECRET_KEY = requireSecret("JWT_SECRET_KEY");
const JWT_REFRESH_SECRET_KEY = requireSecret("JWT_REFRESH_SECRET_KEY");
const TOKEN_HASH_SECRET = requireSecret("TOKEN_HASH_SECRET");

if (
  new Set([JWT_SECRET_KEY, JWT_REFRESH_SECRET_KEY, TOKEN_HASH_SECRET]).size !== 3
) {
  throw new Error(
    "JWT_SECRET_KEY, JWT_REFRESH_SECRET_KEY, and TOKEN_HASH_SECRET must all be distinct secrets.",
  );
}

const TOKEN_EXPIRES = parsePositiveInt(
  process.env.TOKEN_EXPIRES,
  900000,
  "TOKEN_EXPIRES",
); // 15 minutes

const TOKEN_EXPIRES_STRING = process.env.TOKEN_EXPIRES_STRING || "15m";

const REFRESH_TOKEN_EXPIRES = parsePositiveInt(
  process.env.REFRESH_TOKEN_EXPIRES,
  1296000000,
  "REFRESH_TOKEN_EXPIRES",
); // 15 days

const REFRESH_TOKEN_EXPIRES_STRING =
  process.env.REFRESH_TOKEN_EXPIRES_STRING || "15d";

const BCRYPT_SALT = parsePositiveInt(process.env.BCRYPT_SALT, 10, "BCRYPT_SALT");

const NODE_ENV = process.env.NODE_ENV || "development";

const CORS_ORIGINS = (
  process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:5173"
)
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const parseTrustProxy = (raw?: string): boolean | number | string => {
  if (!raw || raw.trim() === "") {
    return NODE_ENV === "production" ? 1 : false;
  }
  const normalized = raw.trim().toLowerCase();
  // Map "true" to 1 hop so express-rate-limit v8 does not throw ERR_ERL_PERMISSIVE_TRUST_PROXY.
  if (normalized === "true") return 1;
  if (normalized === "false") return false;
  const asNumber = Number(normalized);
  if (Number.isInteger(asNumber) && asNumber >= 0) return asNumber;
  return raw.trim();
};

const TRUST_PROXY = parseTrustProxy(process.env.TRUST_PROXY);

const EMAIL_HOST = process.env.EMAIL_HOST;

const EMAIL_USER = process.env.EMAIL_USER;

const EMAIL_PASSWORD = process.env.EMAIL_PASSWORD;

const BASE_URL = process.env.BASE_URL;

const FRONTEND_URL = (
  process.env.FRONTEND_URL || "http://localhost:3000"
).replace(/\/+$/, "");

const PAYMENT_WEBHOOK_SECRET =
  process.env.PAYMENT_WEBHOOK_SECRET?.trim() || undefined;

const DELIVERY_BASE_FEE = parseNonNegativeNumber(
  process.env.DELIVERY_BASE_FEE,
  35,
  "DELIVERY_BASE_FEE",
);

const DELIVERY_EXTRA_STORE_FEE = parseNonNegativeNumber(
  process.env.DELIVERY_EXTRA_STORE_FEE,
  10,
  "DELIVERY_EXTRA_STORE_FEE",
);

const DELIVERY_FREE_SHIPPING_THRESHOLD = parseNonNegativeNumber(
  process.env.DELIVERY_FREE_SHIPPING_THRESHOLD,
  0,
  "DELIVERY_FREE_SHIPPING_THRESHOLD",
);

const DEFAULT_COMMISSION_RATE = parseRate(
  process.env.DEFAULT_COMMISSION_RATE,
  0.1,
  "DEFAULT_COMMISSION_RATE",
);

const DELIVERY_MAX_COD_CASH_IN_HAND = parseNonNegativeNumber(
  process.env.DELIVERY_MAX_COD_CASH_IN_HAND,
  10000,
  "DELIVERY_MAX_COD_CASH_IN_HAND",
);

const rawGatewayMode = (process.env.PAYMENT_GATEWAY_MODE || "sandbox")
  .trim()
  .toLowerCase();
if (rawGatewayMode !== "sandbox" && rawGatewayMode !== "kashier") {
  throw new Error(
    "Environment variable PAYMENT_GATEWAY_MODE must be 'sandbox' or 'kashier'.",
  );
}
const PAYMENT_GATEWAY_MODE: "sandbox" | "kashier" = rawGatewayMode;

const requireValidHttpUrl = (value: string | undefined, name: string) => {
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Invalid protocol");
    }
  } catch {
    throw new Error(`Environment variable ${name} must be a valid http(s) URL.`);
  }
};

const rawSmsProviderMode = (process.env.SMS_PROVIDER_MODE || "sandbox")
  .trim()
  .toLowerCase();
if (rawSmsProviderMode !== "sandbox" && rawSmsProviderMode !== "webhook") {
  throw new Error(
    "Environment variable SMS_PROVIDER_MODE must be 'sandbox' or 'webhook'.",
  );
}
const SMS_PROVIDER_MODE: "sandbox" | "webhook" = rawSmsProviderMode;
const SMS_WEBHOOK_URL = process.env.SMS_WEBHOOK_URL?.trim() || undefined;
const SMS_WEBHOOK_TOKEN = process.env.SMS_WEBHOOK_TOKEN?.trim() || undefined;
if (SMS_PROVIDER_MODE === "webhook") {
  requireValidHttpUrl(SMS_WEBHOOK_URL, "SMS_WEBHOOK_URL");
}

const rawPushProviderMode = (process.env.PUSH_PROVIDER_MODE || "sandbox")
  .trim()
  .toLowerCase();
if (rawPushProviderMode !== "sandbox" && rawPushProviderMode !== "webhook") {
  throw new Error(
    "Environment variable PUSH_PROVIDER_MODE must be 'sandbox' or 'webhook'.",
  );
}
const PUSH_PROVIDER_MODE: "sandbox" | "webhook" = rawPushProviderMode;
const PUSH_WEBHOOK_URL = process.env.PUSH_WEBHOOK_URL?.trim() || undefined;
const PUSH_WEBHOOK_TOKEN = process.env.PUSH_WEBHOOK_TOKEN?.trim() || undefined;
if (PUSH_PROVIDER_MODE === "webhook") {
  requireValidHttpUrl(PUSH_WEBHOOK_URL, "PUSH_WEBHOOK_URL");
}

const parseBooleanEnv = (raw: string | undefined, fallback: boolean): boolean => {
  if (!raw || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }
  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return true;
  }
  return fallback;
};

const EXTERNAL_NOTIFICATIONS_ENABLED = parseBooleanEnv(
  process.env.EXTERNAL_NOTIFICATIONS_ENABLED,
  true,
);

const parseNonNegativeInt = (
  raw: string | undefined,
  fallback: number,
  name: string,
): number => {
  if (!raw || raw.trim() === "") return fallback;
  const trimmed = raw.split("#")[0].replace(/;+$/, "").trim();
  if (trimmed === "") return fallback;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Environment variable ${name} must be a non-negative integer.`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(
      `Environment variable ${name} must be a safe non-negative integer.`,
    );
  }
  return parsed;
};

const MONGO_MAX_POOL_SIZE = parsePositiveInt(
  process.env.MONGO_MAX_POOL_SIZE,
  20,
  "MONGO_MAX_POOL_SIZE",
);
const MONGO_MIN_POOL_SIZE = parseNonNegativeInt(
  process.env.MONGO_MIN_POOL_SIZE,
  2,
  "MONGO_MIN_POOL_SIZE",
);
if (MONGO_MIN_POOL_SIZE > MONGO_MAX_POOL_SIZE) {
  throw new Error("MONGO_MIN_POOL_SIZE cannot exceed MONGO_MAX_POOL_SIZE.");
}
const MONGO_SERVER_SELECTION_TIMEOUT_MS = parsePositiveInt(
  process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS,
  5000,
  "MONGO_SERVER_SELECTION_TIMEOUT_MS",
);
const MONGO_SOCKET_TIMEOUT_MS = parsePositiveInt(
  process.env.MONGO_SOCKET_TIMEOUT_MS,
  45000,
  "MONGO_SOCKET_TIMEOUT_MS",
);

const REDIS_URL = process.env.REDIS_URL?.trim() || undefined;
const CACHE_ENABLED = parseBooleanEnv(process.env.CACHE_ENABLED, true);
const CACHE_MAX_MEMORY_ENTRIES = parsePositiveInt(
  process.env.CACHE_MAX_MEMORY_ENTRIES,
  2000,
  "CACHE_MAX_MEMORY_ENTRIES",
);
const AUTH_CACHE_TTL_SECONDS = parsePositiveInt(
  process.env.AUTH_CACHE_TTL_SECONDS,
  45,
  "AUTH_CACHE_TTL_SECONDS",
);

const rawQueueMode = (process.env.QUEUE_MODE || "auto").trim().toLowerCase();
if (rawQueueMode !== "auto" && rawQueueMode !== "memory" && rawQueueMode !== "bullmq") {
  throw new Error(
    "Environment variable QUEUE_MODE must be 'auto', 'memory', or 'bullmq'.",
  );
}
const QUEUE_MODE: "auto" | "memory" | "bullmq" = rawQueueMode;
const QUEUE_MAX_RETRIES = parseNonNegativeInt(
  process.env.QUEUE_MAX_RETRIES,
  3,
  "QUEUE_MAX_RETRIES",
);
const BACKGROUND_JOBS_ENABLED = parseBooleanEnv(
  process.env.BACKGROUND_JOBS_ENABLED,
  NODE_ENV !== "test",
);
const UNPAID_ORDER_TIMEOUT_MINUTES = parsePositiveInt(
  process.env.UNPAID_ORDER_TIMEOUT_MINUTES,
  60,
  "UNPAID_ORDER_TIMEOUT_MINUTES",
);

const VALID_LOG_LEVELS = new Set([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);
const rawLogLevel = (
  process.env.LOG_LEVEL || (NODE_ENV === "test" ? "silent" : "info")
)
  .trim()
  .toLowerCase();
if (!VALID_LOG_LEVELS.has(rawLogLevel)) {
  throw new Error(
    "Environment variable LOG_LEVEL must be one of: fatal, error, warn, info, debug, trace, silent.",
  );
}
const LOG_LEVEL = rawLogLevel as
  | "fatal"
  | "error"
  | "warn"
  | "info"
  | "debug"
  | "trace"
  | "silent";

const SLOW_QUERY_THRESHOLD_MS = parsePositiveInt(
  process.env.SLOW_QUERY_THRESHOLD_MS,
  100,
  "SLOW_QUERY_THRESHOLD_MS",
);

const SHUTDOWN_TIMEOUT_MS = parsePositiveInt(
  process.env.SHUTDOWN_TIMEOUT_MS,
  10000,
  "SHUTDOWN_TIMEOUT_MS",
);

const KASHIER_MERCHANT_ID = process.env.KASHIER_MERCHANT_ID?.trim() || undefined;
const KASHIER_API_KEY = process.env.KASHIER_API_KEY?.trim() || undefined;
const KASHIER_SECRET_KEY = process.env.KASHIER_SECRET_KEY?.trim() || undefined;
const KASHIER_BASE_URL = (
  process.env.KASHIER_BASE_URL || "https://test-checkout.kashier.io"
).replace(/\/+$/, "");
const KASHIER_API_BASE_URL = (
  process.env.KASHIER_API_BASE_URL || "https://test-api.kashier.io"
).replace(/\/+$/, "");

if (
  PAYMENT_GATEWAY_MODE === "kashier" &&
  (!KASHIER_MERCHANT_ID || !KASHIER_API_KEY || !KASHIER_SECRET_KEY)
) {
  throw new Error(
    "KASHIER_MERCHANT_ID, KASHIER_API_KEY, and KASHIER_SECRET_KEY are required when PAYMENT_GATEWAY_MODE=kashier.",
  );
}

const environment = {
  PORT,
  MONGODB_URI,
  JWT_SECRET_KEY,
  JWT_REFRESH_SECRET_KEY,
  TOKEN_EXPIRES,
  REFRESH_TOKEN_EXPIRES,
  BCRYPT_SALT,
  NODE_ENV,
  CORS_ORIGINS,
  TRUST_PROXY,
  REFRESH_TOKEN_EXPIRES_STRING,
  TOKEN_EXPIRES_STRING,
  EMAIL_HOST,
  EMAIL_USER,
  EMAIL_PASSWORD,
  BASE_URL,
  FRONTEND_URL,
  TOKEN_HASH_SECRET,
  PAYMENT_WEBHOOK_SECRET,
  DELIVERY_BASE_FEE,
  DELIVERY_EXTRA_STORE_FEE,
  DELIVERY_FREE_SHIPPING_THRESHOLD,
  DEFAULT_COMMISSION_RATE,
  DELIVERY_MAX_COD_CASH_IN_HAND,
  PAYMENT_GATEWAY_MODE,
  KASHIER_MERCHANT_ID,
  KASHIER_API_KEY,
  KASHIER_SECRET_KEY,
  KASHIER_BASE_URL,
  KASHIER_API_BASE_URL,
  SMS_PROVIDER_MODE,
  SMS_WEBHOOK_URL,
  SMS_WEBHOOK_TOKEN,
  PUSH_PROVIDER_MODE,
  PUSH_WEBHOOK_URL,
  PUSH_WEBHOOK_TOKEN,
  EXTERNAL_NOTIFICATIONS_ENABLED,
  MONGO_MAX_POOL_SIZE,
  MONGO_MIN_POOL_SIZE,
  MONGO_SERVER_SELECTION_TIMEOUT_MS,
  MONGO_SOCKET_TIMEOUT_MS,
  REDIS_URL,
  CACHE_ENABLED,
  CACHE_MAX_MEMORY_ENTRIES,
  AUTH_CACHE_TTL_SECONDS,
  QUEUE_MODE,
  QUEUE_MAX_RETRIES,
  BACKGROUND_JOBS_ENABLED,
  UNPAID_ORDER_TIMEOUT_MINUTES,
  LOG_LEVEL,
  SLOW_QUERY_THRESHOLD_MS,
  SHUTDOWN_TIMEOUT_MS,
};

export default environment;
