import crypto from "crypto";

process.env.NODE_ENV = "test";
process.env.PAYMENT_GATEWAY_MODE = "sandbox";

if (!process.env.JWT_SECRET_KEY || process.env.JWT_SECRET_KEY.length < 32) {
  process.env.JWT_SECRET_KEY = "test_jwt_access_secret_key_at_least_32_chars_long_111";
}
if (
  !process.env.JWT_REFRESH_SECRET_KEY ||
  process.env.JWT_REFRESH_SECRET_KEY.length < 32
) {
  process.env.JWT_REFRESH_SECRET_KEY =
    "test_jwt_refresh_secret_key_at_least_32_chars_long_222";
}
if (
  !process.env.TOKEN_HASH_SECRET ||
  process.env.TOKEN_HASH_SECRET.length < 32
) {
  process.env.TOKEN_HASH_SECRET =
    "test_token_hash_secret_key_at_least_32_chars_long_333";
}
if (
  !process.env.PAYMENT_WEBHOOK_SECRET ||
  process.env.PAYMENT_WEBHOOK_SECRET.length < 32
) {
  process.env.PAYMENT_WEBHOOK_SECRET =
    "test_webhook_secret_key_at_least_32_chars_long_12345";
}

export const computeTestWebhookSignature = (rawBody: string): string => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET!;
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
};
