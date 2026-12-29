import crypto from "crypto";
import { NextFunction, Request, Response, RequestHandler } from "express";
import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import { handlePaymentWebhook } from "../services/handle-payment-webhook.service";
import {
  parseKashierWebhookPayload,
  verifyKashierWebhookSignature,
} from "../services/payment-gateway.service";
import { PaymentWebhookInput } from "../validations/payment-webhook.validation";

/**
 * Verifies the webhook HMAC-SHA256 signature BEFORE payload validation runs
 * (fail-closed if secret is unconfigured). Supports both Kashier webhook
 * (`x-kashier-signature`) and internal/sandbox raw-body HMAC (`x-webhook-signature`).
 * Always verifies against `req.rawBody` so global `xss` middleware cannot alter signed fields.
 */
export const verifyPaymentWebhookSignature: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    const rawBody = (req as any).rawBody as Buffer | undefined;
    const kashierSig = req.headers["x-kashier-signature"];

    if (kashierSig !== undefined) {
      if (!environment.KASHIER_SECRET_KEY) {
        throw new AppError("Kashier webhook is not configured", 503);
      }
      if (typeof kashierSig !== "string" || !rawBody || !Buffer.isBuffer(rawBody)) {
        throw new AppError("Invalid webhook signature", 401);
      }

      let rawParsed: any;
      try {
        rawParsed = JSON.parse(rawBody.toString("utf8"));
      } catch {
        throw new AppError("Invalid webhook payload", 400);
      }

      const valid = verifyKashierWebhookSignature(rawParsed, kashierSig);
      if (!valid) {
        throw new AppError("Invalid webhook signature", 401);
      }
      req.body = parseKashierWebhookPayload(rawParsed);
      next();
      return;
    }

    const secret = environment.PAYMENT_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) {
      throw new AppError("Payment webhook is not configured", 503);
    }

    const signatureHeader = req.headers["x-webhook-signature"];
    if (
      !rawBody ||
      !Buffer.isBuffer(rawBody) ||
      typeof signatureHeader !== "string" ||
      !signatureHeader
    ) {
      throw new AppError("Invalid webhook signature", 401);
    }

    const normalizedSig = signatureHeader.replace(/^sha256=/i, "").trim();
    if (!/^[a-fA-F0-9]{64}$/.test(normalizedSig)) {
      throw new AppError("Invalid webhook signature", 401);
    }

    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedHex, "hex");
    const actualBuf = Buffer.from(normalizedSig, "hex");

    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      throw new AppError("Invalid webhook signature", 401);
    }

    next();
  } catch (err: any) {
    next(err);
  }
};

export const paymentWebhookHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const payload = req.body as PaymentWebhookInput;
    await handlePaymentWebhook(payload);

    // Return minimal acknowledgment — never leak raw order PII from webhook.
    res.status(200).json({ status: "ok" });
  } catch (err: any) {
    next(err);
  }
};
