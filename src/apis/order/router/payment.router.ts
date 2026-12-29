import { Router } from "express";
import validate from "../../../middlewares/validate-body.middleware";
import {
  paymentWebhookHandler,
  verifyPaymentWebhookSignature,
} from "../controllers/payment-webhook.controller";
import { paymentWebhookSchema } from "../validations/payment-webhook.validation";

const paymentRouter = Router();

// Authenticate webhook signature BEFORE Zod validation so unauthenticated callers cannot probe schemas.
paymentRouter.post(
  "/webhook",
  verifyPaymentWebhookSignature,
  validate(paymentWebhookSchema),
  paymentWebhookHandler,
);

export default paymentRouter;
