import crypto from "crypto";
import environment from "../../../config/environment";
import logger from "../../../utils/logger";
import AppError from "../../../utils/app-error";
import { fromMinorUnits } from "../../../utils/money.util";
import { PaymentProvider } from "../models/payment.model";
import { PaymentWebhookInput } from "../validations/payment-webhook.validation";

export interface CreateGatewaySessionInput {
  orderId: string;
  providerOrderId: string;
  amountMinor: number;
  currency: string;
  customerName: string;
  phoneNumber: string;
}

export interface CreateGatewaySessionResult {
  provider: Exclude<PaymentProvider, "cod">;
  checkoutUrl: string;
  sessionToken: string;
  rawResponseMeta: Record<string, unknown>;
}

export interface ExecuteGatewayRefundInput {
  provider: PaymentProvider;
  providerOrderId: string;
  transactionId?: string;
  amountMinor: number;
  currency: string;
  reason?: string;
  idempotencyKey?: string;
}

export interface ExecuteGatewayRefundResult {
  refundTransactionId: string;
  rawResponseMeta: Record<string, unknown>;
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const KASHIER_SUCCESS_STATUSES = new Set(["PAY", "CAPTURE", "SUCCESS", "PAID"]);
const KASHIER_FAILURE_STATUSES = new Set([
  "FAIL",
  "FAILED",
  "FAILURE",
  "DECLINED",
  "UNSUCCESSFUL",
]);
const KASHIER_REFUND_STATUSES = new Set(["REFUND", "REFUNDED"]);

/**
 * Creates a payment session via Kashier HPP (when `PAYMENT_GATEWAY_MODE=kashier`)
 * or the local sandbox adapter (default).
 */
export const createGatewayPaymentSession = (
  input: CreateGatewaySessionInput,
): CreateGatewaySessionResult => {
  const amountStr = fromMinorUnits(input.amountMinor).toFixed(2);
  const currency = input.currency.toUpperCase();

  if (environment.PAYMENT_GATEWAY_MODE === "kashier") {
    const merchantId = environment.KASHIER_MERCHANT_ID!;
    const apiKey = environment.KASHIER_API_KEY!;
    const path = `/?payment=${merchantId}.${input.providerOrderId}.${amountStr}.${currency}`;
    const hash = crypto
      .createHmac("sha256", apiKey)
      .update(path)
      .digest("hex");

    const params = new URLSearchParams({
      merchantId,
      orderId: input.providerOrderId,
      amount: amountStr,
      currency,
      hash,
      mode: environment.NODE_ENV === "production" ? "live" : "test",
      merchantRedirect: `${environment.FRONTEND_URL}/orders/${input.orderId}/payment-result`,
      serverWebhook: `${environment.BASE_URL || "http://localhost:4000"}/payments/webhook`,
      display: "en",
    });

    return {
      provider: "kashier",
      checkoutUrl: `${environment.KASHIER_BASE_URL}/?${params.toString()}`,
      sessionToken: hash,
      rawResponseMeta: {
        mode: "kashier",
        merchantId,
        providerOrderId: input.providerOrderId,
      },
    };
  }

  const sessionToken = crypto.randomBytes(32).toString("hex");
  const params = new URLSearchParams({
    providerOrderId: input.providerOrderId,
    amount: amountStr,
    currency,
  });

  return {
    provider: "sandbox",
    checkoutUrl: `${environment.FRONTEND_URL}/sandbox-checkout?${params.toString()}`,
    sessionToken,
    rawResponseMeta: {
      mode: "sandbox",
      providerOrderId: input.providerOrderId,
    },
  };
};

const getVerifiedKashierKeySet = (
  body: any,
  signatureHeader: string,
): Set<string> | null => {
  const secret = environment.KASHIER_SECRET_KEY;
  if (!secret) {
    throw new AppError("Kashier webhook is not configured", 503);
  }

  const data = body?.data;
  const signatureKeys = data?.signatureKeys;
  const normalizedSig = String(signatureHeader || "").trim();

  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray(signatureKeys) ||
    signatureKeys.length === 0 ||
    !/^[a-fA-F0-9]{64}$/.test(normalizedSig)
  ) {
    return null;
  }

  const keySet = new Set<string>();
  const queryParts: string[] = [];

  for (const key of signatureKeys) {
    if (typeof key !== "string" || key.length === 0 || FORBIDDEN_KEYS.has(key)) {
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(data, key)) {
      return null;
    }
    const rawVal = data[key];
    if (typeof rawVal === "object" && rawVal !== null) {
      return null;
    }
    keySet.add(key);
    const value = rawVal === undefined || rawVal === null ? "" : String(rawVal);
    queryParts.push(`${key}=${value}`);
  }

  // Require critical payment fields to be covered by the HMAC signature.
  const hasOrderRef = keySet.has("merchantOrderId") || keySet.has("orderId");
  if (
    !hasOrderRef ||
    !keySet.has("amount") ||
    !keySet.has("currency") ||
    !keySet.has("status")
  ) {
    return null;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(queryParts.join("&"))
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(normalizedSig, "hex");

  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }

  return keySet;
};

/**
 * Verifies Kashier webhook HMAC-SHA256 signature using `signatureKeys`
 * against `KASHIER_SECRET_KEY` (timing-safe comparison).
 * Enforces that critical payment fields are signed and blocks prototype keys.
 */
export const verifyKashierWebhookSignature = (
  body: any,
  signatureHeader: string,
): boolean => getVerifiedKashierKeySet(body, signatureHeader) !== null;

/**
 * Verifies AND parses a Kashier webhook payload, binding every consumed
 * identifier strictly to fields covered by the HMAC `signatureKeys`.
 */
export const verifyAndParseKashierWebhook = (
  body: any,
  signatureHeader: string,
): PaymentWebhookInput => {
  const keySet = getVerifiedKashierKeySet(body, signatureHeader);
  if (!keySet) {
    throw new AppError("Invalid webhook signature", 401);
  }
  const data = body.data;

  // Reject unsigned order-reference or transactionId injection attempts.
  if (
    (Object.prototype.hasOwnProperty.call(data, "merchantOrderId") &&
      data.merchantOrderId !== undefined &&
      data.merchantOrderId !== null &&
      !keySet.has("merchantOrderId")) ||
    (Object.prototype.hasOwnProperty.call(data, "orderId") &&
      data.orderId !== undefined &&
      data.orderId !== null &&
      !keySet.has("orderId")) ||
    (Object.prototype.hasOwnProperty.call(data, "transactionId") &&
      data.transactionId !== undefined &&
      data.transactionId !== null &&
      !keySet.has("transactionId"))
  ) {
    throw new AppError("Unsigned webhook identifier field", 401);
  }

  return parseKashierWebhookPayload(body, keySet);
};

/**
 * Normalizes a verified Kashier webhook payload into the shared webhook schema.
 * Derives `event` strictly from the HMAC-signed `data.status` field so an
 * unsigned top-level `body.event` can never override payment status.
 */
export const parseKashierWebhookPayload = (
  body: any,
  signedKeys?: Set<string>,
): PaymentWebhookInput => {
  const data = body?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new AppError("Invalid Kashier webhook payload", 400);
  }

  const canRead = (key: string) => !signedKeys || signedKeys.has(key);
  const signedStatus = String(data.status || "").trim().toUpperCase();
  const signedMerchantOrderId = canRead("merchantOrderId")
    ? String(data.merchantOrderId || "").trim()
    : "";
  const signedOrderId = canRead("orderId")
    ? String(data.orderId || "").trim()
    : "";
  const providerOrderId = signedMerchantOrderId || signedOrderId;
  const transactionId = canRead("transactionId")
    ? String(data.transactionId || "").trim() || undefined
    : undefined;
  const amount = Number(data.amount);
  const currency = String(data.currency || "").trim().toUpperCase();

  let event: PaymentWebhookInput["event"];
  if (KASHIER_REFUND_STATUSES.has(signedStatus)) {
    event = "payment.refunded";
  } else if (KASHIER_FAILURE_STATUSES.has(signedStatus)) {
    event = "payment.failed";
  } else if (KASHIER_SUCCESS_STATUSES.has(signedStatus)) {
    event = "payment.succeeded";
  } else {
    throw new AppError("Unsupported Kashier webhook status", 400);
  }

  const eventId = String(
    transactionId
      ? `kashier:${transactionId}:${event}`
      : `kashier:${providerOrderId}:${event}`,
  ).trim();

  if (!providerOrderId || !Number.isFinite(amount) || amount <= 0) {
    throw new AppError("Invalid Kashier webhook payload", 400);
  }

  if (currency !== "EGP") {
    throw new AppError("Unsupported webhook currency", 400);
  }

  return {
    eventId,
    providerOrderId,
    transactionId,
    event,
    amount,
    currency: "EGP",
  };
};

/**
 * Executes a refund against Kashier v3 REST API or the local sandbox adapter.
 * Always called OUTSIDE a MongoDB transaction so HTTP latency never holds DB locks.
 */
export const executeGatewayRefund = async (
  input: ExecuteGatewayRefundInput,
): Promise<ExecuteGatewayRefundResult> => {
  if (input.provider === "kashier") {
    const secret = environment.KASHIER_SECRET_KEY;
    if (!secret) {
      throw new AppError("Kashier gateway is not configured", 503);
    }
    if (!input.transactionId) {
      throw new AppError(
        "Missing gateway transactionId required for Kashier refund",
        409,
      );
    }

    const url = `${environment.KASHIER_API_BASE_URL}/v3/orders/${encodeURIComponent(input.providerOrderId)}/transactions/${encodeURIComponent(input.transactionId)}`;
    const response = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: secret,
        "Content-Type": "application/json",
        ...(input.idempotencyKey
          ? { "Idempotency-Key": input.idempotencyKey }
          : {}),
      },
      body: JSON.stringify({
        apiOperation: "REFUND",
        reason: input.reason || "Order cancelled refund",
        transaction: {
          amount: fromMinorUnits(input.amountMinor),
        },
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const errorText = (await response.text().catch(() => "")).slice(0, 300);
      logger.error(
        { status: response.status, errorText },
        "[KashierRefund] Failed",
      );
      throw new AppError("Payment gateway refund request failed", 502);
    }

    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new AppError("Invalid JSON response from payment gateway", 502);
    }

    const gatewayStatus = String(
      data?.response?.status || data?.status || "",
    )
      .trim()
      .toUpperCase();
    if (!["REFUNDED", "SUCCESS", "APPROVED"].includes(gatewayStatus)) {
      logger.error({ gatewayStatus }, "[KashierRefund] Non-success gateway status");
      throw new AppError("Payment gateway did not confirm refund", 502);
    }

    const refundTransactionId = String(
      data?.response?.transactionId || data?.transactionId || "",
    ).trim();
    if (!refundTransactionId) {
      throw new AppError(
        "Payment gateway refund response missing transactionId",
        502,
      );
    }

    return {
      refundTransactionId,
      rawResponseMeta: {
        mode: "kashier",
        refundedAmountMinor: input.amountMinor,
        gatewayStatus,
        reason: input.reason || null,
      },
    };
  }

  return {
    refundTransactionId: `sbx_ref_${crypto.randomBytes(12).toString("hex")}`,
    rawResponseMeta: {
      mode: "sandbox",
      refundedAmountMinor: input.amountMinor,
      reason: input.reason || null,
    },
  };
};
