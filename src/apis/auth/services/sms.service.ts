import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import logger from "../../../utils/logger";

export type SmsChannel = "sms" | "whatsapp";

export interface SentSmsRecord {
  to: string;
  message: string;
  channel: SmsChannel;
}

export const sentSmsInTest: SentSmsRecord[] = [];

const maskPhone = (phone: string): string => {
  const digits = phone.replace(/\s+/g, "");
  if (digits.length <= 4) return "****";
  return `***${digits.slice(-4)}`;
};

export async function sendSms(payload: SentSmsRecord): Promise<void> {
  if (environment.NODE_ENV === "test") {
    sentSmsInTest.push(payload);
    return;
  }

  if (
    environment.SMS_PROVIDER_MODE === "webhook" &&
    environment.SMS_WEBHOOK_URL
  ) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (environment.SMS_WEBHOOK_TOKEN) {
      headers.authorization = `Bearer ${environment.SMS_WEBHOOK_TOKEN}`;
    }

    const res = await fetch(environment.SMS_WEBHOOK_URL, {
      method: "POST",
      headers,
      redirect: "error",
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      throw new AppError("Failed to deliver verification SMS", 502);
    }
    return;
  }

  // Sandbox mode: never log raw OTP content.
  if (environment.NODE_ENV === "development") {
    logger.info(
      { channel: payload.channel, recipient: maskPhone(payload.to) },
      "[SMS Sandbox] Queued message",
    );
  }
}
