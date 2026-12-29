import { z } from "zod";
import net from "net";

const parseOptionalQueryInt = (value: unknown) => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    return Number(trimmed);
  }
  return value;
};

const isPrivateIpv4 = (ip: string): boolean => {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
  return false;
};

export const isPrivateOrLocalHost = (hostname: string): boolean => {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    return isPrivateIpv4(lower);
  }
  if (ipVersion === 6) {
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("ff")
    ) {
      return true;
    }
    const mappedPrefix = "::ffff:";
    if (lower.startsWith(mappedPrefix)) {
      const tail = lower.slice(mappedPrefix.length);
      if (net.isIP(tail) === 4) {
        return isPrivateIpv4(tail);
      }
      return true;
    }
  }
  return false;
};

export const isSafePushEndpointUrl = (
  value: string,
  options: { requireHttps?: boolean; blockPrivate?: boolean } = {},
): boolean => {
  try {
    const parsed = new URL(value);
    if (options.requireHttps) {
      if (parsed.protocol !== "https:") return false;
    } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (options.blockPrivate && isPrivateOrLocalHost(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

export const notificationIdParamsSchema = z.object({
  id: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid notification id"),
});

export const getNotificationsQuerySchema = z.object({
  page: z
    .preprocess(
      parseOptionalQueryInt,
      z.number().int().positive().max(10000, "Page is too large").optional(),
    )
    .default(1),
  limit: z
    .preprocess(
      parseOptionalQueryInt,
      z.number().int().positive().max(100, "Limit cannot exceed 100").optional(),
    )
    .default(20),
  cursor: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === ""
        ? undefined
        : typeof value === "string"
          ? value.trim()
          : value,
    z.string().max(256, "Invalid pagination cursor").optional(),
  ),
});

export const registerPushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .min(10)
    .max(2048, "Push endpoint is too long")
    .refine(
      (value) =>
        isSafePushEndpointUrl(value, {
          requireHttps: process.env.NODE_ENV === "production",
          blockPrivate:
            process.env.PUSH_PROVIDER_MODE?.trim().toLowerCase() === "webhook" ||
            process.env.NODE_ENV === "production",
        }),
      "Invalid push subscription endpoint URL",
    ),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(512),
    auth: z.string().trim().min(8).max(256),
  }),
});

export type RegisterPushSubscriptionInput = z.infer<
  typeof registerPushSubscriptionSchema
>;
