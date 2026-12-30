import { z } from "zod";

/**
 * Strict HTTP(S) URL validator for user-supplied image/logo/photo URLs.
 * Rejects `javascript:`, `vbscript:`, `data:`, `file:`, and oversized strings
 * (e.g., inline base64 data URIs) to prevent stored XSS and document bloat.
 */
export const safeHttpUrlSchema = (fieldLabel: string, maxLength = 1000) =>
  z
    .string()
    .trim()
    .min(1, `${fieldLabel} cannot be empty`)
    .max(maxLength, `${fieldLabel} is too long`)
    .refine((val) => {
      try {
        const parsed = new URL(val);
        return (
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          parsed.hostname.length > 0 &&
          !parsed.username &&
          !parsed.password
        );
      } catch {
        return false;
      }
    }, `${fieldLabel} must be a valid http(s) URL`);
