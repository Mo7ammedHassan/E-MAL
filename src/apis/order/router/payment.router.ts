import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import { Role } from "../../auth/models/user.model";
import {
  paymentWebhookHandler,
  verifyPaymentWebhookSignature,
} from "../controllers/payment-webhook.controller";
import { refundOrderPaymentHandler } from "../controllers/refund-order-payment.controller";
import { refundOrderSchema } from "../validations/assign-delivery.validation";
import { orderIdParamsSchema } from "../validations/create-order.validation";
import { paymentWebhookSchema } from "../validations/payment-webhook.validation";

const paymentRouter = Router();

// Authenticate webhook signature BEFORE Zod validation so unauthenticated callers cannot probe schemas.
paymentRouter.post(
  "/webhook",
  verifyPaymentWebhookSignature,
  validate(paymentWebhookSchema),
  paymentWebhookHandler,
);

paymentRouter.post(
  "/:orderId/refund",
  authorized,
  isAuthorized(Role.ADMIN, Role.ACCOUNTING),
  validateParams(orderIdParamsSchema),
  validate(refundOrderSchema),
  refundOrderPaymentHandler,
);

export default paymentRouter;
