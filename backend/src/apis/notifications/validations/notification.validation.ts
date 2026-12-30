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

const expandIpv6Hextets = (ip: string): number[] | null => {
  // Handle trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1).
  let normalized = ip.toLowerCase();
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.includes(".")) {
    const v4Part = normalized.slice(lastColon + 1);
    if (net.isIP(v4Part) !== 4) return null;
    const octets = v4Part.split(".").map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const out: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };

  if (halves.length === 2) {
    const left = parseSide(halves[0]);
    const right = parseSide(halves[1]);
    if (!left || !right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  const full = parseSide(normalized);
  return full && full.length === 8 ? full : null;
};

const isPrivateIpv6 = (ip: string): boolean => {
  // Reject any IPv6 literal with zone identifier unconditionally.
  if (ip.includes("%")) return true;

  const h = expandIpv6Hextets(ip);
  if (!h) return true; // Fail closed on unparseable IPv6.

  const isZeroPrefix = (count: number) => {
    for (let i = 0; i < count; i++) {
      if (h[i] !== 0) return false;
    }
    return true;
  };

  // Unspecified (::/128), loopback (::1/128), and IPv4-compatible (::/96)
  if (isZeroPrefix(6)) return true;

  // IPv4-mapped (::ffff:0:0/96) -> validate embedded IPv4
  if (isZeroPrefix(5) && h[5] === 0xffff) {
    const ipv4 = `${(h[6] >> 8) & 0xff}.${h[6] & 0xff}.${(h[7] >> 8) & 0xff}.${h[7] & 0xff}`;
    return isPrivateIpv4(ipv4);
  }

  // ULA (fc00::/7)
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  // Link-local (fe80::/10)
  if ((h[0] & 0xffc0) === 0xfe80) return true;
  // Multicast (ff00::/8)
  if ((h[0] & 0xff00) === 0xff00) return true;
  // NAT64 (64:ff9b::/96 & 64:ff9b:1::/48)
  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    if (h[2] === 1 || (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0)) {
      return true;
    }
  }
  // 6to4 (2002::/16)
  if (h[0] === 0x2002) return true;
  // Teredo (2001::/32)
  if (h[0] === 0x2001 && h[1] === 0x0000) return true;

  return false;
};

export const isPrivateOrLocalHost = (hostname: string): boolean => {
  const lower = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    !lower ||
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  // Any host containing a zone delimiter or colon should be checked strictly as IPv6.
  if (lower.includes("%")) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    return isPrivateIpv4(lower);
  }
  if (ipVersion === 6 || lower.includes(":")) {
    return isPrivateIpv6(lower);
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
